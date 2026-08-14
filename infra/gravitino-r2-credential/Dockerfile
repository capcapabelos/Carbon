# syntax=docker/dockerfile:1
#
# B·1 — el `CredentialProvider` de R2 para el Iceberg REST server de Gravitino.
#
# ⭐ Se compila CONTRA LA IMAGEN QUE SE DESPLIEGA, no contra Maven Central. El classpath
# del build es literalmente el mismo `libs/` que el pod monta, así que «compila» y «carga
# en el pod» son la misma afirmación. Y no hace falta que Apache publique los artefactos.
#
# ⭐ Sin Gradle ni Maven: son dos clases y CERO dependencias de runtime (HS256 es
# `javax.crypto.Mac`). `javac` + `jar` bastan, y el build no descarga nada.
#
#   docker build --target gate .            # ⇐ el gate de B·1: falla el build si algo falla
#   docker build --target jar  -o out .     # deja `out/carbon-r2-credential.jar`
#
FROM apache/gravitino-iceberg-rest:1.2.0 AS deps

########################  build + gate  ########################
FROM eclipse-temurin:17-jdk AS build
WORKDIR /w

# El classpath real del IRC: los 174 jars de la distribución.
COPY --from=deps /root/gravitino-iceberg-rest-server/libs /libs

COPY src/main/java/ src/main/java/
COPY src/main/resources/ src/main/resources/

RUN javac -encoding UTF-8 -cp "/libs/*" -d classes \
      $(find src/main/java -name '*.java') \
 && cp -r src/main/resources/. classes/ \
 && jar --create --file carbon-r2-credential.jar -C classes .

# ── El gate. Va en el build a propósito: un jar que no pasa B·1 no llega a existir.
FROM build AS gate
COPY src/gate/java/ src/gate/java/
RUN javac -encoding UTF-8 -cp "/libs/*:carbon-r2-credential.jar" -d gate-classes \
      $(find src/gate/java -name '*.java')
RUN java -Dfile.encoding=UTF-8 \
      -cp "/libs/*:carbon-r2-credential.jar:gate-classes" \
      io.carbon.gravitino.credential.B1Gate

########################  la salida  ###########################
# `--target jar -o out` escribe el jar en el host sin arrastrar nada más.
FROM scratch AS jar
COPY --from=gate /w/carbon-r2-credential.jar /carbon-r2-credential.jar
