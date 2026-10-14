FROM golang:1.27.1-alpine@sha256:8a5910f31396cd4d89662f56c68b3ae31d374308270a1c3bd96672ee5ed43414 AS gosu-build

ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org

# Rebuild unchanged gosu 1.19 source; retain symbols for vulnerability analysis.
RUN go install -trimpath -ldflags="-d -w" github.com/tianon/gosu@6456aaa0f3c854d199d0f037f068eb97515b7513 \
    && go version -m /go/bin/gosu

FROM postgres:16.15-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea

LABEL org.opencontainers.image.title="Imani UAT PostgreSQL" \
    imani.gosu.source="6456aaa0f3c854d199d0f037f068eb97515b7513" \
    imani.gosu.compiler="go1.27.1"

COPY --from=gosu-build --chmod=0755 /go/bin/gosu /usr/local/bin/gosu

RUN gosu --version \
    && test "$(gosu postgres id -u)" = "70" \
    && test "$(gosu postgres id -g)" = "70"
