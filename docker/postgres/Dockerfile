FROM golang:1.27.3-alpine@sha256:fa3d596898d9f126af7c01d14ee7597bab3f39cccf392ef36b69fe77cd681f18 AS gosu-build

ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org

# Keep gosu source pinned; patch its two vulnerable dependencies, not the scanner report.
RUN go mod download github.com/tianon/gosu@6456aaa0f3c854d199d0f037f068eb97515b7513 \
    && cp -R "$(go list -m -f '{{.Dir}}' github.com/tianon/gosu@6456aaa0f3c854d199d0f037f068eb97515b7513)" /src \
    && chmod -R u+w /src \
    && cd /src \
    && go get github.com/moby/sys/user@v0.4.1 golang.org/x/sys@v0.44.0 \
    && go mod verify \
    && go test ./... \
    && go build -trimpath -ldflags="-d -w" -o /go/bin/gosu . \
    && go version -m /go/bin/gosu

FROM postgres:16.15-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea

LABEL org.opencontainers.image.title="Imani UAT PostgreSQL" \
    imani.gosu.source="6456aaa0f3c854d199d0f037f068eb97515b7513" \
    imani.gosu.compiler="go1.27.3" \
    imani.gosu.dependency-patches="moby-sys-user-v0.4.1,x-sys-v0.44.0"

RUN apk upgrade --no-cache && apk add --no-cache 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1'

COPY --from=gosu-build --chmod=0755 /go/bin/gosu /usr/local/bin/gosu

RUN gosu --version \
    && test "$(gosu postgres id -u)" = "70" \
    && test "$(gosu postgres id -g)" = "70"
