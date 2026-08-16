package io.paladio.spark.jdbc

import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.sql.{Connection, Driver}
import java.time.Duration
import java.util.Properties

import com.fasterxml.jackson.databind.ObjectMapper
import org.apache.spark.sql.jdbc.JdbcConnectionProvider

/**
 * ⭐⭐⭐ El proveedor de conexiones JDBC de Carbon.
 *
 * Spark llama a `getConnection` justo antes de abrir la conexión al origen. Ese es el
 * único instante en el que la credencial hace falta — así que es el único instante en
 * el que existe.
 *
 * ── CÓMO SE ACTIVA ─────────────────────────────────────────────────
 * `canHandle` sólo dice que sí cuando las opciones traen `carbon.connection`. Sin esa
 * marca, Spark usa su proveedor de siempre: este plugin **no secuestra** ninguna
 * conexión JDBC que no sea nuestra, y eso importa porque el SPI es global al proceso.
 *
 * ── LO QUE VIAJA EN LA SESIÓN, Y LO QUE NO ─────────────────────────
 * Viaja un **token de la cara** (`carbon.face.token`): de corta vida, revocable y
 * auditable. NO viaja la contraseña del origen.
 *
 * ⚠️ La diferencia no es cosmética. Con la contraseña en `SparkConf` cualquier volcado
 * de configuración la lleva, y la única defensa es `spark.redaction.regex` — una lista
 * de nombres. Un token corto que además hay que canjear deja el secreto del cliente
 * fuera del alcance de un `SET -v`.
 *
 * ── ⛔ Y NO SE CACHEA ──────────────────────────────────────────────
 * Cada apertura vuelve a preguntar. Es I/O extra por conexión (no por fila), y es lo
 * que hace que revocar `CONNECTION_USE` surta efecto de verdad: una credencial
 * cacheada convertiría el TTL en un adorno, que es justo lo que este diseño evita.
 */
class CarbonJdbcConnectionProvider extends JdbcConnectionProvider {

  /** El nombre con el que Spark lo identifica (`spark.sql.sources.disabledJdbcConnProviderList`). */
  override val name: String = "carbon"

  private val mapper = new ObjectMapper()

  private val http: HttpClient = HttpClient.newBuilder()
    .connectTimeout(Duration.ofSeconds(10))
    .build()

  override def canHandle(driver: Driver, options: Map[String, String]): Boolean =
    options.contains(CarbonJdbcConnectionProvider.OPT_CONEXION)

  /**
   * ⚠️ `false`: este proveedor **no toca el contexto de seguridad de la JVM**. Los que
   * hacen Kerberos devuelven `true` y Spark los serializa de otra forma. Mentir aquí
   * haría que Spark tomara precauciones que no hacen falta —o al revés—.
   */
  override def modifiesSecurityContext(driver: Driver, options: Map[String, String]): Boolean = false

  override def getConnection(driver: Driver, options: Map[String, String]): Connection = {
    import CarbonJdbcConnectionProvider._

    val conexion = options.getOrElse(OPT_CONEXION,
      throw new IllegalStateException(s"falta la opción `$OPT_CONEXION`"))
    val base = options.getOrElse(OPT_CARA,
      throw new IllegalStateException(
        s"falta `$OPT_CARA`: el proveedor de Carbon no sabe a qué cara pedir la credencial"))
    val token = options.getOrElse(OPT_TOKEN,
      throw new IllegalStateException(
        s"falta `$OPT_TOKEN`: sin token no se puede autorizar el uso de «$conexion»"))
    val workspace = options.getOrElse(OPT_WORKSPACE,
      throw new IllegalStateException(s"falta `$OPT_WORKSPACE`"))

    val cuerpo = mapper.createObjectNode()
    cuerpo.put("connection", conexion)
    cuerpo.put("workspaceId", workspace)

    val req = HttpRequest.newBuilder()
      .uri(URI.create(s"${base.stripSuffix("/")}/api/connections/credential"))
      .timeout(Duration.ofSeconds(15))
      .header("content-type", "application/json")
      .header("authorization", s"Bearer $token")
      .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(cuerpo)))
      .build()

    val res = http.send(req, HttpResponse.BodyHandlers.ofString())
    if (res.statusCode() != 200) {
      // ⚠️ El motivo de la cara se propaga TAL CUAL: dice «falta CONNECTION_USE», que es
      // accionable. Un «authentication failed» del driver mandaría a revisar la
      // contraseña cuando el problema es un permiso.
      throw new IllegalStateException(
        s"la cara denegó la credencial de «$conexion» (${res.statusCode()}): ${recorta(res.body())}")
    }

    val json = mapper.readTree(res.body())
    val usuario = Option(json.get("user")).map(_.asText()).getOrElse("")
    val clave = Option(json.get("password")).map(_.asText()).getOrElse("")
    if (usuario.isEmpty || clave.isEmpty) {
      throw new IllegalStateException(s"la cara no devolvió credencial utilizable para «$conexion»")
    }

    val props = new Properties()
    // Se copian las opciones JDBC del usuario MENOS las nuestras y menos cualquier
    // credencial que alguien hubiera intentado colar por las opciones.
    options.foreach { case (k, v) =>
      val kl = k.toLowerCase
      if (!NUESTRAS.contains(kl) && !PROHIBIDAS.contains(kl) && kl != "url") props.put(k, v)
    }
    props.put("user", usuario)
    props.put("password", clave)

    val url = options.getOrElse("url",
      throw new IllegalStateException("falta la opción `url` de JDBC"))

    // ⭐ El único punto donde la credencial existe: se entrega al driver y se va con la
    // conexión. No se guarda, no se cachea, no se registra.
    driver.connect(url, props)
  }

  private def recorta(s: String): String = if (s.length > 200) s.take(200) else s
}

object CarbonJdbcConnectionProvider {
  /** ⚠️ En minúsculas: Spark normaliza las claves de las opciones JDBC. */
  val OPT_CONEXION = "carbon.connection"
  val OPT_CARA = "carbon.face.url"
  val OPT_TOKEN = "carbon.face.token"
  val OPT_WORKSPACE = "carbon.workspace"

  private val NUESTRAS = Set(OPT_CONEXION, OPT_CARA, OPT_TOKEN, OPT_WORKSPACE)

  /**
   * ⛔ Si alguien pone `password` en las opciones, se DESCARTA. Es la misma regla que la
   * gramática ya aplica al rechazar secretos en el DDL: aquí no se puede rechazar la
   * sentencia, pero sí garantizar que un secreto escrito a mano no llegue al driver ni
   * se mezcle con el que sí está autorizado.
   */
  private val PROHIBIDAS = Set("password", "user", "secret", "token", "pwd", "passwd")
}
