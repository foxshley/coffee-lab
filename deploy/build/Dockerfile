# Build Coffee Lab releases for native Pi and portable Linux containers.

FROM node:22.24.0-trixie@sha256:797b650165d4bcb42a5b09cf1322cd75269a46d9aa4c7dcfae4442f30b0380ea AS npm
WORKDIR /src/assets

COPY assets/package.json assets/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM hexpm/elixir:1.20.5-erlang-29.2.1-debian-trixie-20261218@sha256:b51d552ca94777715279a436ab50898627a01b2e08eedfb3079acb6b2d598a58 AS build
ARG TARGETARCH
ARG COFFEE_LAB_SOURCE_URL
ARG COFFEE_LAB_REQUIRE_SOURCE
ARG RENDER_GIT_COMMIT
ARG RENDER_GIT_REPO_SLUG
ARG RENDER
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
RUN case "$TARGETARCH" in arm64) test "$(uname -m)" = aarch64 ;; amd64) test "$(uname -m)" = x86_64 ;; *) exit 1 ;; esac \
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
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY licenses/ licenses/
COPY lib/ lib/
COPY priv/ priv/
COPY assets/ assets/
COPY --from=npm /usr/local/bin/node /usr/local/bin/node
COPY --from=npm /src/assets/node_modules assets/node_modules

# Validate the release layout and remove the generated cookie before archiving.
RUN mix assets.setup && mix assets.deploy \
 && mix release --no-compile --overwrite \
 && test -x _build/prod/rel/coffee_lab/bin/coffee_lab \
 && test -s _build/prod/rel/coffee_lab/lib/coffee_lab-*/priv/static/cache_manifest.json \
 && test -s _build/prod/rel/coffee_lab/lib/coffee_lab-*/priv/static/legal/index.html \
 && test -s _build/prod/rel/coffee_lab/lib/coffee_lab-*/priv/static/legal/LICENSE.txt \
 && case "$TARGETARCH" in arm64) file _build/prod/rel/coffee_lab/erts-*/bin/beam.smp | grep -i "ARM aarch64" ;; amd64) file _build/prod/rel/coffee_lab/erts-*/bin/beam.smp | grep -i "x86-64" ;; esac \
 && cp LICENSE _build/prod/rel/coffee_lab/LICENSE \
 && rm _build/prod/rel/coffee_lab/releases/COOKIE

FROM build AS archive
ARG TARGETARCH
RUN test "$TARGETARCH" = arm64 \
 && mkdir /out \
 && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C _build/prod/rel/coffee_lab -cf /tmp/coffee-lab-release.tar . \
 && gzip -n -c /tmp/coffee-lab-release.tar > /out/coffee-lab-linux-arm64.tar.gz \
 && rm /tmp/coffee-lab-release.tar \
 && cd /out && sha256sum coffee-lab-linux-arm64.tar.gz > coffee-lab-linux-arm64.tar.gz.sha256

# Export only the archive and its checksum.
FROM scratch AS artifact
COPY --from=archive /out/ /

# The portable container runs the same release, without Elixir build tools.
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS runtime
RUN sed -i \
    -e 's|^URIs: http://deb.debian.org/debian$|URIs: http://snapshot.debian.org/archive/debian/20261218T000000Z/|' \
    -e 's|^URIs: http://deb.debian.org/debian-security$|URIs: http://snapshot.debian.org/archive/debian-security/20261218T000000Z/|' \
    /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends ca-certificates curl libssl3t64 libncurses6 libstdc++6 libsctp1 socat \
 && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 10001 coffee-lab \
 && useradd --system --uid 10001 --gid 10001 --home-dir /var/lib/coffee-lab --shell /usr/sbin/nologin coffee-lab \
 && install -d -o coffee-lab -g coffee-lab -m 0700 /var/lib/coffee-lab

COPY --from=build /src/_build/prod/rel/coffee_lab /opt/coffee-lab
WORKDIR /opt/coffee-lab
COPY --chmod=755 deploy/build/start-cloud.sh /opt/coffee-lab/bin/start-cloud
ENV HOME=/var/lib/coffee-lab \
    RELEASE_TMP=/var/lib/coffee-lab \
    RELEASE_DISTRIBUTION=none \
    LANG=C.UTF-8
USER 10001:10001
CMD ["bin/coffee_lab", "start"]
