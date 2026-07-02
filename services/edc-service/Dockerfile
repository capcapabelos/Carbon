# syntax=docker/dockerfile:1
#
# Fase 2 — conector EDC propio de Carbon, con data plane S3.
# Inyecta nuestro módulo (connector/build.gradle.kts) en el árbol de Samples
# pineado por SHA y lo compila. Un único jar, lo usan provider y consumer.

########################  Stage 1 — build  ########################
FROM eclipse-temurin:17-jdk AS builder
ARG SAMPLES_SHA=cc7a7e35dd37eae5f3646d0d87c1593e9f573f0e

RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
RUN git clone https://github.com/eclipse-edc/Samples.git . \
    && git checkout ${SAMPLES_SHA}

# Inyecta nuestro launcher como subproyecto y lo registra en el settings.
COPY connector/build.gradle.kts /src/edc-service-connector/build.gradle.kts
RUN printf '\ninclude(":edc-service-connector")\n' >> settings.gradle.kts

RUN ./gradlew --no-daemon edc-service-connector:build

########################  Stage 2 — runtime  ######################
FROM eclipse-temurin:17-jre AS runtime
WORKDIR /app
COPY --from=builder /src/edc-service-connector/build/libs/connector.jar /app/connector.jar
# config montada vía compose. management: 19193 (prov) / 29193 (cons)
EXPOSE 19193 19194 29193 29194
