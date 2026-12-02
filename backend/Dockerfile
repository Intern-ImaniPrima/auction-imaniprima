FROM node:22-alpine AS base

WORKDIR /app

RUN apk upgrade --no-cache && apk add --no-cache 'openssl>=3.5.10-r0' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1'
RUN npm install --global npm@11.21.2

COPY package*.json ./
COPY prisma ./prisma

FROM base AS dependencies

RUN npm ci
RUN npx prisma generate

FROM dependencies AS migration-dependencies

RUN npm prune --omit=dev \
    && node -e "const fs = require('node:fs'); if (!fs.existsSync('node_modules/prisma/build/index.js')) throw new Error('Migration CLI missing'); for (const name of ['jest', 'eslint', 'nodemon', 'supertest', 'prettier']) { if (fs.existsSync('node_modules/' + name)) throw new Error('Development tooling remains in migration: ' + name); }" \
    && npm cache clean --force

FROM node:22-alpine AS migrate

WORKDIR /app

ENV NODE_ENV=production

RUN apk upgrade --no-cache && apk add --no-cache 'openssl>=3.5.10-r0' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1' \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=migration-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node scripts/start-deployment.js ./scripts/start-deployment.js

USER node

CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM dependencies AS production-dependencies

# Prisma's optional CLI peer survives npm prune; migrations use the separate migrate stage.
RUN npm prune --omit=dev \
    && rm -rf node_modules/prisma node_modules/@prisma/config node_modules/deepmerge-ts \
    && node -e "const fs = require('node:fs'); for (const name of ['prisma', '@prisma/config', 'deepmerge-ts']) { if (fs.existsSync('node_modules/' + name)) throw new Error('Build tooling remains in runtime: ' + name); } new (require('@prisma/client').PrismaClient)();" \
    && npm cache clean --force

FROM node:22-alpine AS production

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

RUN apk upgrade --no-cache && apk add --no-cache 'openssl>=3.5.10-r0' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1' \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node src ./src
COPY --chown=node:node scripts/start-deployment.js ./scripts/start-deployment.js
COPY --chown=node:node scripts/bootstrap-marketplace.js ./scripts/bootstrap-marketplace.js

RUN mkdir -p /app/uploads && chown node:node /app/uploads

USER node

EXPOSE 3000

CMD ["node", "src/server.js"]
