FROM golang:1.27.2-alpine@sha256:f92b6ef800e499660581efdabdf25d9d817a9d124eaf900924f0504e7e27e12d AS build

ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org

# Keep the existing CLI source and change only the compiler and affected modules.
RUN go mod download github.com/minio/mc@7394ce0dd2a80935aded936b09fa12cbb3cb8096 \
    && cp -a "$(go list -m -f '{{.Dir}}' github.com/minio/mc@7394ce0dd2a80935aded936b09fa12cbb3cb8096)" /src \
    && chmod -R u+w /src

WORKDIR /src
RUN go get golang.org/x/crypto@v0.57.0 golang.org/x/net@v0.60.0 \
    golang.org/x/text@v0.42.0 google.golang.org/grpc@v1.83.2 \
    github.com/prometheus/prometheus@v0.311.3
RUN go mod tidy \
    && go mod verify \
    && go build -mod=readonly -trimpath \
    -ldflags="-d -w -X github.com/minio/mc/cmd.Version=2026-10-12T00:00:00Z -X github.com/minio/mc/cmd.ReleaseTag=IMANI.LOCAL.2026-10-12 -X github.com/minio/mc/cmd.CommitID=7394ce0dd2a80935aded936b09fa12cbb3cb8096 -X github.com/minio/mc/cmd.CopyrightYear=2026" \
    -o /out/mc . \
    && go version -m /out/mc \
    && cp go.mod /out/go.mod \
    && cp go.sum /out/go.sum

FROM alpine:3.24.2@sha256:294b683cb724975bec92580e1e685676bd4b50bda910ddb8c51d4cabeaec77e6
RUN apk add --no-cache --upgrade 'zlib>=1.3.2-r1'
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN addgroup -g 10001 app \
    && adduser -D -u 10001 -G app app

LABEL org.opencontainers.image.title="Imani UAT MinIO client" \
    org.opencontainers.image.source="https://github.com/minio/mc" \
    org.opencontainers.image.revision="7394ce0dd2a80935aded936b09fa12cbb3cb8096" \
    org.opencontainers.image.licenses="AGPL-3.0-or-later" \
    imani.mc.compiler="go1.27.2" \
    imani.mc.patch-set="2026-10-12"

COPY --from=build --chmod=0755 /out/mc /usr/local/bin/mc
COPY --from=build /src/LICENSE /licenses/mc-LICENSE
COPY --from=build /out/go.mod /out/go.sum /build-info/
ENV HOME=/tmp MC_CONFIG_DIR=/tmp/mc
USER 10001:10001
ENTRYPOINT ["mc"]
