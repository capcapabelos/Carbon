package io.carbon.gravitino.credential;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.ServiceLoader;
import org.apache.gravitino.credential.Credential;
import org.apache.gravitino.credential.CredentialPropertyUtils;
import org.apache.gravitino.credential.CredentialProvider;
import org.apache.gravitino.credential.PathBasedCredentialContext;
import org.apache.gravitino.credential.S3TokenCredential;

/**
 * ⭐⭐⭐ B·1 · EL GATE DEL PROVIDER — en frío, sin cluster y sin red.
 *
 * <p>B·0 midió que R2 acepta la temporal acuñada por la vía JWT local. B·1 lleva ese
 * cómputo a Java y comprueba las <b>cuatro cosas que pueden romperse en silencio</b>. Las
 * cuatro fallan con un 403 en producción y ninguna con un error al arrancar, que es
 * justamente por lo que hay un gate:
 *
 * <pre>
 *   ①  DETERMINISMO   mismas entradas ⇒ mismo JWT ⇒ mismo secreto derivado
 *   ②  VECTOR DORADO  el MISMO token que produce la sonda TS de B·0, byte a byte
 *   ③  LA TRADUCCIÓN  toIcebergProperties emite `s3.session-token` y no nombres internos
 *   ④  EL ÁMBITO      lectura vs escritura, prefijo del contexto, y el rechazo a no acotar
 * </pre>
 *
 * <p>③ es el que justifica el gate entero: si el provider devolviera una `Credential`
 * propia en vez de la {@link S3TokenCredential} de serie, arrancaría igual, vendería igual,
 * y el cliente sencillamente no encontraría la credencial en el `loadTable`.
 *
 * <p>Correr: ver el Dockerfile de este directorio (`docker build --target gate .`).
 */
public final class B1Gate {

  // ── El vector dorado, de `scripts/warehouse/b1-vector-dorado.ts` ────────────────
  // Entradas SINTÉTICAS: no hay ningún secreto real aquí.
  private static final String V_HOST = "c0ffee0000000000000000000000dead.r2.cloudflarestorage.com";
  private static final String V_ACCOUNT = "c0ffee0000000000000000000000dead";
  private static final String V_PARENT_ID = "f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0";
  private static final String V_PARENT_SECRET = "no-es-un-secreto-de-verdad-solo-un-vector-de-prueba";
  private static final String V_BUCKET = "lakehouse";
  private static final String V_PREFIX = "w_deadbeef/ns/tabla/";
  private static final long V_IAT = 1_700_000_000L;
  private static final long V_TTL = 900L;

  private static final String V_JWT =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
          + "eyJidWNrZXQiOiJsYWtlaG91c2UiLCJzY29wZSI6Im9iamVjdC1yZWFkLW9ubHkiLCJwYXRocyI6eyJwcmVmaXhQYXRo"
          + "cyI6WyJ3X2RlYWRiZWVmL25zL3RhYmxhLyJdLCJvYmplY3RQYXRocyI6W119LCJzdWIiOiJjMGZmZWUwMDAwMDAwMDAw"
          + "MDAwMDAwMDAwMDAwZGVhZCIsImlzcyI6ImYwZjBmMGYwZjBmMGYwZjBmMGYwZjBmMGYwZjBmMGYwIiwiYXVkIjoiYzBm"
          + "ZmVlMDAwMDAwMDAwMDAwMDAwMDAwMDAwMGRlYWQucjIuY2xvdWRmbGFyZXN0b3JhZ2UuY29tIiwiaWF0IjoxNzAwMDAw"
          + "MDAwLCJleHAiOjE3MDAwMDA5MDB9."
          + "4RKWRLVmTfaK3vJOevI3UnSuC7490pNEngj_c3uacVA";
  private static final String V_SECRET =
      "cfc946107155188bc094e4f920f4a00af6cff64c8af846740900a10a99d82a07";
  private static final long V_EXPIRE_MS = 1_700_000_900_000L;

  private static int fallos = 0;

  public static void main(String[] args) {
    System.out.println();
    System.out.println("⭐⭐⭐ B·1 · el CredentialProvider de R2, en frío");
    System.out.println();

    determinismo();
    vectorDorado();
    traduccion();
    ambito();
    registro();

    System.out.println();
    if (fallos == 0) {
      System.out.println("⭐ B·1 VERDE: el provider computa lo que R2 aceptó en B·0, lo entrega");
      System.out.println("  como S3TokenCredential y acota por el prefijo del contexto.");
      System.out.println("  ⇒ B·2 (el jar al classpath del IRC) tiene suelo.");
      System.out.println();
    } else {
      System.out.println("⛔ B·1 ROJO: " + fallos + " comprobacion(es) fallaron. NO desplegar el jar.");
      System.out.println();
      System.exit(1);
    }
  }

  // ── ① determinismo ────────────────────────────────────────────────────────────
  private static void determinismo() {
    System.out.println("── ① DETERMINISMO · mismas entradas ⇒ mismo JWT ⇒ mismo secreto");
    R2TempCredentials a = vector();
    R2TempCredentials b = vector();
    check("mismo JWT", a.jwt().equals(b.jwt()));
    check("mismo secretAccessKey", a.secretAccessKey().equals(b.secretAccessKey()));
    check("mismo sessionToken", a.sessionToken().equals(b.sessionToken()));

    // Y el control negativo: si NADA distingue dos acuñaciones, el test de arriba pasaría
    // aunque el cómputo devolviera una constante.
    R2TempCredentials otro =
        R2TempCredentials.mint(
            V_HOST, V_ACCOUNT, V_PARENT_ID, V_PARENT_SECRET, V_BUCKET,
            R2TempCredentials.SCOPE_READ, Collections.singletonList(V_PREFIX), V_IAT + 1, V_TTL);
    check("un iat distinto da un secreto distinto", !a.secretAccessKey().equals(otro.secretAccessKey()));
    System.out.println();
  }

  // ── ② vector dorado ───────────────────────────────────────────────────────────
  private static void vectorDorado() {
    System.out.println("── ② VECTOR DORADO · idéntico al que produce la sonda TS de B·0");
    R2TempCredentials c = vector();
    check("el JWT coincide byte a byte", V_JWT.equals(c.jwt()));
    if (!V_JWT.equals(c.jwt())) {
      System.out.println("      esperado " + V_JWT);
      System.out.println("      obtenido " + c.jwt());
    }
    check("el secreto derivado coincide", V_SECRET.equals(c.secretAccessKey()));
    check("el accessKeyId es el parent, tal cual", V_PARENT_ID.equals(c.accessKeyId()));
    check("el sessionToken es base64(\"jwt/\"+jwt)",
        c.sessionToken().equals(java.util.Base64.getEncoder()
            .encodeToString(("jwt/" + V_JWT).getBytes(java.nio.charset.StandardCharsets.US_ASCII))));
    check("expireTimeInMs = exp*1000", c.expireTimeInMs() == V_EXPIRE_MS);
    System.out.println();
  }

  // ── ③ la traducción al cliente ────────────────────────────────────────────────
  private static void traduccion() {
    System.out.println("── ③ LA TRADUCCIÓN · lo que acaba viendo el cliente Iceberg");
    Credential cred = provider().getCredential(leer("s3://lakehouse/w_deadbeef/ns/tabla"));
    check("es la S3TokenCredential DE SERIE", cred instanceof S3TokenCredential);

    Map<String, String> props = CredentialPropertyUtils.toIcebergProperties(cred);
    check("emite s3.access-key-id", props.containsKey("s3.access-key-id"));
    check("emite s3.secret-access-key", props.containsKey("s3.secret-access-key"));
    check("emite s3.session-token", props.containsKey("s3.session-token"));
    check("NO filtra nombres internos de Gravitino", !props.containsKey("s3-session-token"));
    check("la credencial CADUCA (no es la llave larga)", cred.expireTimeInMs() > 0);
    System.out.println("      claves entregadas: " + new java.util.TreeSet<>(props.keySet()));
    System.out.println();
  }

  // ── ④ el ámbito ───────────────────────────────────────────────────────────────
  private static void ambito() {
    System.out.println("── ④ EL ÁMBITO · scope y prefijo salen del contexto");
    R2TokenCredentialProvider p = provider();

    String leido = claims(p.getCredential(leer("s3://lakehouse/w_deadbeef/ns/tabla")));
    check("una lectura pide object-read-only", leido.contains("\"scope\":\"object-read-only\""));
    check("y acota al prefijo de la tabla", leido.contains("\"prefixPaths\":[\"w_deadbeef/ns/tabla/\"]"));

    String escrito = claims(p.getCredential(escribir("s3://lakehouse/w_deadbeef/ns/tabla")));
    check("una escritura pide object-read-write", escrito.contains("\"scope\":\"object-read-write\""));

    check("el bucket sale de la ubicación", leido.contains("\"bucket\":\"lakehouse\""));

    // Lo que NO debe hacer: vender sin acotar, o mezclar dos buckets en un JWT.
    check("RECHAZA un contexto sin rutas", falla(() -> p.getCredential(leer())));
    check("RECHAZA rutas de dos buckets distintos",
        falla(() -> p.getCredential(leer("s3://lakehouse/a/t", "s3://otro-bucket/b/t"))));
    System.out.println();
  }

  // ── el registro por ServiceLoader ─────────────────────────────────────────────
  //
  // ⚠️ Este censo se hace con el MISMO mecanismo que usa Gravitino y sobre el MISMO
  // `libs/` que monta el pod. El primer intento de contestar esto fue un barrido con
  // `unzip` dentro de la imagen… que no trae `unzip`: 174 jars, cero resultados, y la
  // conclusión falsa «no hay ningún provider registrado». Un censo que no puede fallar
  // en voz alta no es un censo.
  private static void registro() {
    System.out.println("── ⑤ EL REGISTRO · ServiceLoader, que es como Gravitino lo encuentra");
    java.util.List<String> tipos = new java.util.ArrayList<>();
    for (CredentialProvider p : ServiceLoader.load(CredentialProvider.class)) {
      tipos.add(p.credentialType());
    }
    Collections.sort(tipos);
    System.out.println("      declarados en el classpath del IRC: " + tipos);

    int mios = 0;
    for (String t : tipos) {
      if (R2TokenCredentialProvider.R2_TOKEN_CREDENTIAL_TYPE.equalsIgnoreCase(t)) {
        mios++;
      }
    }
    check("el ServiceLoader encuentra `r2-token`", mios == 1);
    check("y NADIE más lo declara (si no: «Multiple credential providers found»)", mios <= 1);

    // La razón de que el tipo sea `r2-token` y no `s3-token`. Es informativo a propósito:
    // que Apache deje de traer su provider de S3 no es un fallo NUESTRO, pero enterarnos
    // por un 403 en producción sí lo sería.
    boolean s3TokenOcupado = tipos.contains("s3-token");
    System.out.println(
        "      `s3-token` ocupado por la distribución: "
            + (s3TokenOcupado ? "SÍ ⇒ el nombre propio es obligatorio" : "no ⇒ revisar la nota del provider"));
    System.out.println();
  }

  // ── utilidades ────────────────────────────────────────────────────────────────

  private static R2TempCredentials vector() {
    return R2TempCredentials.mint(
        V_HOST, V_ACCOUNT, V_PARENT_ID, V_PARENT_SECRET, V_BUCKET,
        R2TempCredentials.SCOPE_READ, Collections.singletonList(V_PREFIX), V_IAT, V_TTL);
  }

  private static R2TokenCredentialProvider provider() {
    Map<String, String> props = new HashMap<>();
    props.put(R2TokenCredentialProvider.PROP_ENDPOINT, "https://" + V_HOST);
    props.put(R2TokenCredentialProvider.PROP_ACCESS_KEY_ID, V_PARENT_ID);
    props.put(R2TokenCredentialProvider.PROP_SECRET_ACCESS_KEY, V_PARENT_SECRET);
    R2TokenCredentialProvider p = new R2TokenCredentialProvider();
    p.initialize(props);
    return p;
  }

  private static PathBasedCredentialContext leer(String... paths) {
    return new PathBasedCredentialContext(
        "gate", Collections.emptySet(), new LinkedHashSet<>(Arrays.asList(paths)));
  }

  private static PathBasedCredentialContext escribir(String... paths) {
    return new PathBasedCredentialContext(
        "gate", new LinkedHashSet<>(Arrays.asList(paths)), Collections.emptySet());
  }

  /** Los claims del JWT que viaja dentro del sessionToken, para poder afirmar sobre ellos. */
  private static String claims(Credential cred) {
    String session = ((S3TokenCredential) cred).sessionToken();
    String jwt = new String(java.util.Base64.getDecoder().decode(session),
        java.nio.charset.StandardCharsets.US_ASCII).substring("jwt/".length());
    return new String(java.util.Base64.getUrlDecoder().decode(jwt.split("\\.")[1]),
        java.nio.charset.StandardCharsets.UTF_8);
  }

  private static boolean falla(Runnable r) {
    try {
      r.run();
      return false;
    } catch (RuntimeException e) {
      return true;
    }
  }

  private static void check(String que, boolean ok) {
    System.out.println("   " + (ok ? "✅" : "⛔") + " " + que);
    if (!ok) {
      fallos++;
    }
  }
}
