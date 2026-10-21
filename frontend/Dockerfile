FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.30.5-alpine@sha256:0985e772fb9f729e6fa0980da05fca5d9c468e870eed43071545afa9d2e27d94 AS production

RUN apk upgrade --no-cache libexpat libx11 pcre2 libpng nghttp2-libs tiff \
    && apk add --no-cache 'libexpat>=2.9.0-r0' 'libx11>=1.8.14-r0' 'tiff>=4.7.2-r0'

ENV STORAGE_PUBLIC_ORIGIN=""
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist/frontend/browser /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=5s \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1/healthz || exit 1
