package io.carbon.gravitino.credential;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * El cómputo de una credencial TEMPORAL de Cloudflare R2, por la vía JWT LOCAL.
 *
 * <p>Es la mitad que R2 valida, y está aquí sola —sin Gravitino, sin red y sin
 * dependencias— para que se pueda probar en frío. B·0 la midió contra el bucket real
 * (`scripts/warehouse/b0-jwt-r2-temporal.ts`); esta clase es su gemela en Java.
 *
 * <pre>
 *   claims  {"bucket":…,"scope":…,["paths":{…},]"sub":…,"iss":…,"aud":…,"iat":…,"exp":…}
 *   firma   HS256 con el PARENT SECRET ACCESS KEY
 *   deriva  secretAccessKey = SHA-256 hex del JWT
 *           sessionToken    = base64("jwt/" + jwt)
 *           accessKeyId     = el parent access key id, tal cual
 * </pre>
 *
 * <p>⚠️ <b>El orden de los claims es parte del contrato, no estética.</b> El secreto es el
 * SHA-256 del JWT <i>serializado</i>: dos implementaciones que emitan las mismas claves en
 * distinto orden derivan secretos distintos. Este orden es el que emite `jose` en la sonda
 * de B·0, y por eso el gate puede exigir que TypeScript y Java produzcan el MISMO token.
 *
 * <p>⛔ <b>Sin librería de JWT a propósito.</b> Este jar aterriza en el classpath del IRC,
 * junto a 174 jars ajenos: una dependencia más es una colisión de versiones esperando. HS256
 * sobre dos base64url es {@link Mac} y nada más.
 *
 * <p>⛔ <b>El claim `actions` NO se emite.</b> El ejemplo publicado por Cloudflare lo
 * incluye y R2 devuelve 400 `InvalidArgument` con él en cualquier forma —incluso vacío—,
 * medido en B·0. `scope` + `paths.prefixPaths` cubren lo que el vending necesita.
 */
public final class R2TempCredentials {

  /** Sólo lectura de objetos. */
  public static final String SCOPE_READ = "object-read-only";
  /** Lectura y escritura de objetos. */
  public static final String SCOPE_WRITE = "object-read-write";

  private final String accessKeyId;
  private final String secretAccessKey;
  private final String sessionToken;
  private final long expireTimeInMs;
  private final String jwt;

  private R2TempCredentials(
      String accessKeyId, String secretAccessKey, String sessionToken, long expireTimeInMs, String jwt) {
    this.accessKeyId = accessKeyId;
    this.secretAccessKey = secretAccessKey;
    this.sessionToken = sessionToken;
    this.expireTimeInMs = expireTimeInMs;
    this.jwt = jwt;
  }

  public String accessKeyId() {
    return accessKeyId;
  }

  public String secretAccessKey() {
    return secretAccessKey;
  }

  public String sessionToken() {
    return sessionToken;
  }

  public long expireTimeInMs() {
    return expireTimeInMs;
  }

  /** El JWT firmado, en claro. Sólo para el gate: NO se registra ni se devuelve por la API. */
  public String jwt() {
    return jwt;
  }

  /**
   * Acuña una temporal. Determinista: con las mismas entradas —{@code issuedAtEpochSec}
   * incluido— produce byte a byte el mismo JWT, y por tanto el mismo secreto derivado.
   *
   * @param endpointHost el host del endpoint S3 de R2, que va en el claim {@code aud}
   * @param accountId la cuenta de Cloudflare ({@code sub})
   * @param parentAccessKeyId la llave larga ({@code iss}), y también el accessKeyId de salida
   * @param parentSecretAccessKey el secreto de la llave larga: la clave HMAC. No se emite
   * @param bucket el bucket de R2 al que se acota
   * @param scope {@link #SCOPE_READ} o {@link #SCOPE_WRITE}
   * @param prefixPaths prefijos a los que se acota, relativos al bucket y sin barra inicial;
   *     vacío = el bucket entero
   * @param issuedAtEpochSec el {@code iat}, en segundos
   * @param ttlSeconds la ventana de validez
   */
  public static R2TempCredentials mint(
      String endpointHost,
      String accountId,
      String parentAccessKeyId,
      String parentSecretAccessKey,
      String bucket,
      String scope,
      List<String> prefixPaths,
      long issuedAtEpochSec,
      long ttlSeconds) {

    require(endpointHost, "endpointHost");
    require(accountId, "accountId");
    require(parentAccessKeyId, "parentAccessKeyId");
    require(parentSecretAccessKey, "parentSecretAccessKey");
    require(bucket, "bucket");
    require(scope, "scope");
    if (ttlSeconds <= 0) {
      throw new IllegalArgumentException("ttlSeconds must be > 0, got " + ttlSeconds);
    }

    long exp = issuedAtEpochSec + ttlSeconds;

    StringBuilder claims = new StringBuilder(256);
    claims.append("{\"bucket\":").append(json(bucket));
    claims.append(",\"scope\":").append(json(scope));
    if (prefixPaths != null && !prefixPaths.isEmpty()) {
      claims.append(",\"paths\":{\"prefixPaths\":[");
      for (int i = 0; i < prefixPaths.size(); i++) {
        if (i > 0) {
          claims.append(',');
        }
        claims.append(json(prefixPaths.get(i)));
      }
      claims.append("],\"objectPaths\":[]}");
    }
    claims.append(",\"sub\":").append(json(accountId));
    claims.append(",\"iss\":").append(json(parentAccessKeyId));
    claims.append(",\"aud\":").append(json(endpointHost));
    claims.append(",\"iat\":").append(issuedAtEpochSec);
    claims.append(",\"exp\":").append(exp);
    claims.append('}');

    String signingInput =
        b64url("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8))
            + "."
            + b64url(claims.toString().getBytes(StandardCharsets.UTF_8));
    String signature = b64url(hmacSha256(parentSecretAccessKey, signingInput));
    String jwt = signingInput + "." + signature;

    return new R2TempCredentials(
        parentAccessKeyId,
        hex(sha256(jwt.getBytes(StandardCharsets.US_ASCII))),
        Base64.getEncoder().encodeToString(("jwt/" + jwt).getBytes(StandardCharsets.US_ASCII)),
        exp * 1000L,
        jwt);
  }

  private static void require(String v, String name) {
    if (v == null || v.trim().isEmpty()) {
      throw new IllegalArgumentException(name + " must not be blank");
    }
  }

  private static byte[] hmacSha256(String key, String data) {
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return mac.doFinal(data.getBytes(StandardCharsets.US_ASCII));
    } catch (Exception e) {
      throw new IllegalStateException("HMAC-SHA256 unavailable", e);
    }
  }

  private static byte[] sha256(byte[] data) {
    try {
      return MessageDigest.getInstance("SHA-256").digest(data);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  private static String b64url(byte[] data) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(data);
  }

  private static String hex(byte[] data) {
    StringBuilder sb = new StringBuilder(data.length * 2);
    for (byte b : data) {
      sb.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
    }
    return sb.toString();
  }

  /** Serializa un string como literal JSON — el mismo escapado que emite `JSON.stringify`. */
  private static String json(String s) {
    StringBuilder sb = new StringBuilder(s.length() + 2).append('"');
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      switch (c) {
        case '"':
          sb.append("\\\"");
          break;
        case '\\':
          sb.append("\\\\");
          break;
        case '\n':
          sb.append("\\n");
          break;
        case '\r':
          sb.append("\\r");
          break;
        case '\t':
          sb.append("\\t");
          break;
        case '\b':
          sb.append("\\b");
          break;
        case '\f':
          sb.append("\\f");
          break;
        default:
          if (c < 0x20) {
            sb.append(String.format("\\u%04x", (int) c));
          } else {
            sb.append(c);
          }
      }
    }
    return sb.append('"').toString();
  }
}
