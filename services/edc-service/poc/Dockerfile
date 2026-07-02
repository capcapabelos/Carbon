# syntax=docker/dockerfile:1
#
# Fase 1 PoC — construye DOS conectores EDC desde los Samples oficiales,
# pineados por SHA (reproducibilidad = requisito de producto).
#
#  · base-connector.jar  → conector base (transfer-00) → lo usa el CONSUMER
#  · proxy-connector.jar → provider con HTTP proxy data plane (transfer-03)
#                          → lo usa el PROVIDER (habilita consumer-pull real)
#
# EDC necesita JDK 17+. El Java del host es 1.8, por eso construimos aquí.

########################  Stage 1 — build  ########################
FROM eclipse-temurin:17-jdk AS builder

# Pin exacto de eclipse-edc/Samples (SHA de main al clonar el 2026-07-02).
# Cambiar este ARG = cambiar de versión de EDC de forma explícita.
ARG SAMPLES_SHA=cc7a7e35dd37eae5f3646d0d87c1593e9f573f0e

RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
# Clone completo + checkout del SHA → garantiza que el commit existe (robusto).
RUN git clone https://github.com/eclipse-edc/Samples.git . \
    && git checkout ${SAMPLES_SHA}

# Compila ambos jars (el proxy depende del conector base, Gradle lo resuelve).
RUN ./gradlew --no-daemon \
      transfer:transfer-00-prerequisites:connector:build \
      transfer:transfer-03-consumer-pull:provider-proxy-data-plane:build

########################  Stage 2 — runtime  ######################
FROM eclipse-temurin:17-jre AS runtime
WORKDIR /app

COPY --from=builder \
  /src/transfer/transfer-00-prerequisites/connector/build/libs/connector.jar \
  /app/base-connector.jar
COPY --from=builder \
  /src/transfer/transfer-03-consumer-pull/provider-proxy-data-plane/build/libs/connector.jar \
  /app/proxy-connector.jar

# La config se monta en /app/config vía docker-compose (editable sin rebuild).
# management: 19193 (provider) / 29193 (consumer) · public: 19291 (provider)
EXPOSE 19193 19291 29193
