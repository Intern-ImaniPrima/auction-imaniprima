FROM node:22-alpine AS build

WORKDIR /app

RUN npm install --global npm@11.21.2
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.30.6-alpine@sha256:583b7f2fce1cdb8da5ad5c39ebd3c33b98b87d493190e548bdee1fa8c619c311 AS production

RUN apk upgrade --no-cache \
    && apk add --no-cache 'libexpat>=2.10.0-r0' 'libx11>=1.8.14-r0' 'tiff>=4.7.2-r0' 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1'

ENV STORAGE_PUBLIC_ORIGIN=""
ENV UPSTREAM_SCHEME=http
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist/frontend/browser /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=5s \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1/healthz || exit 1
