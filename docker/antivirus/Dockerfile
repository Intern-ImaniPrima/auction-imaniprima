FROM clamav/clamav:stable@sha256:ebec5bc138401b36ae987caa1a3fa3c3b2a21ed3d51f0bfa5852825e663e67b0

# Patch the scanner's distribution library without changing the engine/signatures.
RUN apk upgrade --no-cache && apk add --no-cache 'musl>=1.2.6-r3' 'zlib>=1.3.2-r1' 'brotli-libs>=1.2.1-r0' 'libcurl>=8.23.0-r0'
