# Build an ARM64 release archive. This is not a runtime image.

FROM node:22.24.0-trixie@sha256:c87ce58a4fca04d01bc107bdf993660e99cbb5e43dd8926cda6f4fc047df5e33 AS npm
WORKDIR /src/assets

COPY assets/package.json assets/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM hexpm/elixir:1.20.5-erlang-29.2.1-debian-trixie-20261218@sha256:3080666da1fbd764ac89fdd0a5f27c33a862d3c76258b09fff860bbfe2e22a6d AS build
ENV MIX_ENV=prod \
    MIX_REBAR3=/usr/local/bin/rebar3 \
    RELEASE_DISTRIBUTION=none
WORKDIR /src

# Use the immutable Debian archive date matching the base image, not rolling apt.
RUN sed -i 's|^URIs: http://deb.debian.org/debian$|URIs: http://snapshot.debian.org/archive/debian/20261218T000000Z/|; s|^URIs: http://deb.debian.org/debian-security$|URIs: http://snapshot.debian.org/archive/debian-security/20261218T000000Z/|' /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends build-essential git curl ca-certificates file \
 && rm -rf /var/lib/apt/lists/*

# Verify the target architecture and pin the build tools.
RUN test "$(uname -m)" = aarch64 \
 && command -v git && command -v make && command -v gcc \
 && mix local.hex 2.8.0 --force \
 && curl -fsSL https://github.com/erlang/rebar3/releases/download/3.28.0/rebar3 -o /usr/local/bin/rebar3 \
 && echo '5a28b1cca082d3b023ec0f5df9d9f9d52557036c6f2a21c1ffa11b93a984dd42  /usr/local/bin/rebar3' | sha256sum -c - \
 && chmod 755 /usr/local/bin/rebar3

# Compile locked dependencies before copying application source.
COPY mix.exs mix.lock ./
COPY config/config.exs config/prod.exs config/
RUN mix deps.get --only prod --check-locked && mix deps.compile

COPY config/runtime.exs config/
COPY lib/ lib/
COPY priv/ priv/
COPY assets/ assets/
COPY --from=npm /src/assets/node_modules assets/node_modules

# Validate the release layout and remove the generated cookie before archiving.
RUN mix assets.setup && mix assets.deploy \
 && mix release --no-compile --overwrite \
 && test -x _build/prod/rel/coffee_lab/bin/coffee_lab \
 && test -s _build/prod/rel/coffee_lab/lib/coffee_lab-*/priv/static/cache_manifest.json \
 && file _build/prod/rel/coffee_lab/erts-*/bin/beam.smp | grep -i 'ARM aarch64' \
 && rm _build/prod/rel/coffee_lab/releases/COOKIE \
 && mkdir /out \
 && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C _build/prod/rel/coffee_lab -cf /tmp/coffee-lab-release.tar . \
 && gzip -n -c /tmp/coffee-lab-release.tar > /out/coffee-lab-linux-arm64.tar.gz \
 && rm /tmp/coffee-lab-release.tar \
 && cd /out && sha256sum coffee-lab-linux-arm64.tar.gz > coffee-lab-linux-arm64.tar.gz.sha256

# Export only the archive and its checksum.
FROM scratch AS artifact
COPY --from=build /out/ /
