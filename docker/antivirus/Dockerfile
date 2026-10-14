FROM clamav/clamav:stable@sha256:ebec5bc138401b36ae987caa1a3fa3c3b2a21ed3d51f0bfa5852825e663e67b0

# Patch the scanner's distribution library without changing the engine/signatures.
RUN apk upgrade --no-cache pcre2
