# ═══════════════════════════════════════════════════════════════════
# ⭐⭐ La imagen de Spark de Carbon: base de Stackable + JDBC + el proveedor.
#
# ── POR QUÉ UNA IMAGEN Y NO `--packages` ────────────────────────────
# Lo dice la documentación del propio operador: **«JDBC drivers cannot be provisioned
# this way»**. El JVM resuelve los drivers al ARRANCAR, antes de que `--packages` haya
# descargado nada. Y aunque funcionara, `--packages` descarga en cada arranque y
# convierte un fallo de red en un fallo de arranque.
#
# ⚠️ La base y `productVersion` tienen que ir a la par: el operador exige declarar la
# versión del producto que hay dentro (`image.productVersion`), y mentir ahí es cómo se
# acaba con un operador que cree que gestiona una cosa distinta de la que corre.
# ═══════════════════════════════════════════════════════════════════

# ── ① el proveedor, compilado contra la MISMA versión que corre el clúster ──
FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
# El pom primero: así la capa de dependencias se cachea y no se re-descarga Spark entero
# cada vez que cambia una línea de Scala.
COPY pom.xml .
RUN mvn -q -B dependency:go-offline || true
COPY src ./src
RUN mvn -q -B package

# ── ② la imagen final ──────────────────────────────────────────────
FROM oci.stackable.tech/sdp/spark-k8s:4.1.2-stackable26.7.0

# ⚠️ Las imágenes de Stackable corren como usuario sin privilegios; se cambia a root
# sólo para copiar y se vuelve, en vez de dejar el contenedor como root.
USER root

ARG PG_DRIVER_VERSION=42.7.4

# El driver, desde Maven Central. Se fija la versión: un `latest` en un driver es un
# cambio de comportamiento que entra sin que nadie lo pida.
ADD https://repo1.maven.org/maven2/org/postgresql/postgresql/${PG_DRIVER_VERSION}/postgresql-${PG_DRIVER_VERSION}.jar \
    /stackable/spark/jars/postgresql-${PG_DRIVER_VERSION}.jar

COPY --from=build /build/target/carbon-jdbc-provider-1.0.0.jar \
    /stackable/spark/jars/carbon-jdbc-provider-1.0.0.jar

# Los jars tienen que ser legibles por el usuario del producto, que no es root.
#
# ⚠️ Con `RUN chmod` y no con `--chmod`: esa opción exige BuildKit y el builder de Cloud
# Build usa Docker clásico — declararla allí es pedir algo que se ignora en silencio.
# Y va ANTES de `USER stackable`: después se ejecutaría sin privilegios sobre ficheros
# de root.
RUN chmod 644 /stackable/spark/jars/postgresql-${PG_DRIVER_VERSION}.jar \
              /stackable/spark/jars/carbon-jdbc-provider-1.0.0.jar

USER stackable
