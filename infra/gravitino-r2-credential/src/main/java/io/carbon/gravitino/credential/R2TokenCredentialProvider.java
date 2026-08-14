package io.carbon.gravitino.credential;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.apache.gravitino.credential.Credential;
import org.apache.gravitino.credential.CredentialContext;
import org.apache.gravitino.credential.CredentialProvider;
import org.apache.gravitino.credential.PathBasedCredentialContext;
import org.apache.gravitino.credential.S3TokenCredential;

/**
 * `CredentialProvider` de Gravitino que VENDE credenciales TEMPORALES de Cloudflare R2.
 *
 * <p>Es la salida al bloqueo C·2·b del cutover: Lakekeeper vende temporal (855 s) y el IRC
 * de Gravitino, contra R2, sólo sabía entregar `s3-secret-key` —la llave LARGA—, así que
 * migrar habría sido una regresión de seguridad. Este provider iguala la paridad
 * acuñando la temporal por la vía JWT LOCAL: <b>cero llamadas de red</b> en el camino de
 * lectura, que es el argumento entero del cutover.
 *
 * <p>Configuración, en el `.conf` del IRC:
 *
 * <pre>
 *   gravitino.iceberg-rest.credential-providers = r2-token
 * </pre>
 *
 * <p>⭐ <b>No hace falta ningún secreto nuevo.</b> Reutiliza las propiedades que el conf ya
 * tiene para R2 —{@code s3-endpoint}, {@code s3-access-key-id}, {@code s3-secret-access-key}—
 * que son exactamente el <i>parent</i> con el que se firma. Opcionales:
 * {@code r2-account-id} (por defecto se deduce del host del endpoint) y
 * {@code r2-credential-ttl-seconds} (por defecto {@value #DEFAULT_TTL_SECONDS}).
 *
 * <h2>Dos decisiones que no son de estilo</h2>
 *
 * <p>⚠️ <b>El tipo es `r2-token`, no `s3-token`.</b> La distribución del IRC trae
 * `bundles:aws`, que ya registra un provider con el tipo `s3-token`;
 * `CredentialProviderFactory` resuelve por ServiceLoader y <b>revienta con «Multiple
 * credential providers found»</b> si dos declaran el mismo. El nombre es nuestro.
 *
 * <p>⚠️⚠️ <b>Pero la credencial devuelta es la {@link S3TokenCredential} DE SERIE.</b>
 * `CredentialPropertyUtils.toIcebergProperties` despacha por <b>`instanceof` de la clase
 * concreta</b>, no por el string del tipo: una `Credential` propia caería al `else` y el
 * cliente recibiría los nombres internos de Gravitino en vez de `s3.access-key-id` /
 * `s3.secret-access-key` / `s3.session-token`, y <b>no usaría la credencial</b>. Se calca
 * el patrón en la FORMA y se deriva el MECANISMO.
 */
public class R2TokenCredentialProvider implements CredentialProvider {

  /** El tipo con el que se registra este provider. Ver la nota sobre `s3-token`. */
  public static final String R2_TOKEN_CREDENTIAL_TYPE = "r2-token";

  /** Ventana por defecto, en segundos. Comparable a los 855 s que vende Lakekeeper hoy. */
  public static final int DEFAULT_TTL_SECONDS = 900;

  static final String PROP_ENDPOINT = "s3-endpoint";
  static final String PROP_ACCESS_KEY_ID = "s3-access-key-id";
  static final String PROP_SECRET_ACCESS_KEY = "s3-secret-access-key";
  static final String PROP_ACCOUNT_ID = "r2-account-id";
  static final String PROP_TTL_SECONDS = "r2-credential-ttl-seconds";

  private String endpointHost;
  private String accountId;
  private String parentAccessKeyId;
  private String parentSecretAccessKey;
  private int ttlSeconds;

  @Override
  public void initialize(Map<String, String> properties) {
    String endpoint = get(properties, PROP_ENDPOINT);
    if (endpoint == null) {
      throw new IllegalArgumentException(
          PROP_ENDPOINT + " is required by the " + R2_TOKEN_CREDENTIAL_TYPE + " credential provider");
    }
    this.endpointHost = hostOf(endpoint);
    this.parentAccessKeyId = required(properties, PROP_ACCESS_KEY_ID);
    this.parentSecretAccessKey = required(properties, PROP_SECRET_ACCESS_KEY);

    String account = get(properties, PROP_ACCOUNT_ID);
    // El endpoint de R2 es `<accountId>.r2.cloudflarestorage.com`: la cuenta ya está ahí.
    this.accountId = account != null ? account : endpointHost.substring(0, endpointHost.indexOf('.'));

    String ttl = get(properties, PROP_TTL_SECONDS);
    this.ttlSeconds = ttl == null ? DEFAULT_TTL_SECONDS : Integer.parseInt(ttl.trim());
    if (ttlSeconds <= 0) {
      throw new IllegalArgumentException(PROP_TTL_SECONDS + " must be > 0, got " + ttlSeconds);
    }
  }

  @Override
  public String credentialType() {
    return R2_TOKEN_CREDENTIAL_TYPE;
  }

  @Override
  public Credential getCredential(CredentialContext context) {
    if (!(context instanceof PathBasedCredentialContext)) {
      // ⛔ A propósito NO se vende el bucket entero como salida de emergencia: una
      // credencial que no acota es la llave larga con fecha de caducidad, que es
      // exactamente la regresión que este provider existe para evitar.
      throw new IllegalArgumentException(
          "Unsupported credential context "
              + (context == null ? "null" : context.getClass().getName())
              + ": the "
              + R2_TOKEN_CREDENTIAL_TYPE
              + " provider vends scoped credentials and needs paths");
    }
    PathBasedCredentialContext pathContext = (PathBasedCredentialContext) context;

    Set<String> writePaths = pathContext.getWritePaths();
    Set<String> readPaths = pathContext.getReadPaths();
    boolean write = writePaths != null && !writePaths.isEmpty();

    Set<String> paths = new LinkedHashSet<>();
    if (write) {
      paths.addAll(writePaths);
    }
    if (readPaths != null) {
      paths.addAll(readPaths);
    }
    if (paths.isEmpty()) {
      throw new IllegalArgumentException(
          "No read or write paths in the credential context: refusing to vend an unscoped credential");
    }

    String bucket = null;
    // TreeSet: el orden de los prefijos entra en el JWT ⇒ ordenarlos hace la acuñación
    // determinista y, con ella, cacheable y reproducible.
    Set<String> prefixes = new TreeSet<>();
    for (String location : paths) {
      URI uri = URI.create(location);
      String host = uri.getHost();
      if (host == null) {
        throw new IllegalArgumentException("Cannot derive the R2 bucket from location: " + location);
      }
      if (bucket == null) {
        bucket = host;
      } else if (!bucket.equals(host)) {
        // Una credencial de R2 se acuña contra UN bucket: dos no caben en el mismo JWT.
        throw new IllegalArgumentException(
            "Locations span more than one bucket (" + bucket + ", " + host + ")");
      }
      String prefix = uri.getPath() == null ? "" : uri.getPath();
      while (prefix.startsWith("/")) {
        prefix = prefix.substring(1);
      }
      if (!prefix.isEmpty()) {
        prefixes.add(prefix.endsWith("/") ? prefix : prefix + "/");
      }
    }

    List<String> prefixPaths = new ArrayList<>(prefixes);
    // Prefijo vacío = la raíz del bucket. Se deja explícito en vez de acotar a nada.
    if (prefixPaths.isEmpty()) {
      prefixPaths = Collections.emptyList();
    }

    R2TempCredentials minted =
        R2TempCredentials.mint(
            endpointHost,
            accountId,
            parentAccessKeyId,
            parentSecretAccessKey,
            bucket,
            write ? R2TempCredentials.SCOPE_WRITE : R2TempCredentials.SCOPE_READ,
            prefixPaths,
            Instant.now().getEpochSecond(),
            ttlSeconds);

    return new S3TokenCredential(
        minted.accessKeyId(), minted.secretAccessKey(), minted.sessionToken(), minted.expireTimeInMs());
  }

  @Override
  public void close() {}

  private static String hostOf(String endpoint) {
    String withScheme = endpoint.contains("://") ? endpoint : "https://" + endpoint;
    String host = URI.create(withScheme).getHost();
    if (host == null || host.indexOf('.') < 0) {
      throw new IllegalArgumentException("Cannot derive the R2 host from " + PROP_ENDPOINT + ": " + endpoint);
    }
    return host;
  }

  private static String get(Map<String, String> properties, String key) {
    if (properties == null) {
      return null;
    }
    String value = properties.get(key);
    return value == null || value.trim().isEmpty() ? null : value.trim();
  }

  private static String required(Map<String, String> properties, String key) {
    String value = get(properties, key);
    if (value == null) {
      throw new IllegalArgumentException(
          key + " is required by the " + R2_TOKEN_CREDENTIAL_TYPE + " credential provider");
    }
    return value;
  }
}
