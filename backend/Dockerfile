FROM node:22-alpine AS base

WORKDIR /app

RUN apk add --no-cache openssl

COPY package*.json ./
COPY prisma ./prisma

FROM base AS dependencies

RUN npm ci
RUN npx prisma generate

FROM dependencies AS migrate

ENV NODE_ENV=production

USER node

CMD ["npm", "run", "prisma:migrate:deploy"]

FROM dependencies AS production-dependencies

RUN npm prune --omit=dev \
    && rm -rf node_modules/prisma \
    && npm cache clean --force

FROM node:22-alpine AS production

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

RUN apk add --no-cache openssl \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node src ./src

RUN mkdir -p /app/uploads && chown node:node /app/uploads

USER node

EXPOSE 3000

CMD ["node", "src/server.js"]
