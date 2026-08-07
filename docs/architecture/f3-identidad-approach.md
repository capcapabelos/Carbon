# Approach · F3 — Identidad: OIDC para personas, JWT para máquinas

> **Escrito el 2026-08-06, con F2 cerrada.** Reconocimiento hecho contra el CRD instalado,
> Keycloak vivo y el cluster real — no contra la documentación.
>
> **Y el reconocimiento parte F3 en dos**, porque las dos mitades tienen requisitos
> distintos y una de ellas arrastra infraestructura que hoy no existe.
>
> Ejecuta el §5 de [../runbooks/trino-absorcion.md](../runbooks/trino-absorcion.md), y lo
> corrige en dos puntos.

---

## 0 · Los cuatro hallazgos del reconocimiento

### 🔴 H1 · **Stackable NO tiene provider `jwt`** — el runbook pide algo que el CRD no ofrece

`kubectl explain authenticationclasses.spec.provider` → los proveedores son exactamente
**`kerberos` · `ldap` · `oidc` · `static`**. No hay JWT.

El runbook §5 pide:
```properties
http-server.authentication.type=OAUTH2,JWT
http-server.authentication.jwt.key-file=https://<keycloak>/…/certs
```
⇒ **La mitad JWT no se puede expresar con un `AuthenticationClass`.** Va por
`configOverrides`, exactamente como `http-server.http.enabled` en F1. No es un problema —
es saber por dónde entra.

### 🔴 H2 · **El flujo OIDC de navegador exige EXPONER Trino** — y hoy no lo está

`trino-users` en Keycloak ya está configurado, y su propia configuración lo delata:

```
redirectUris : ["https://trino.paladio.io/oauth2/callback"]
webOrigins   : ["https://trino.paladio.io"]
```

Pero el `TrinoCluster` corre con **`listenerClass: cluster-internal`** (decisión deliberada
de F1: *«F1 NO expone; la IP y el DNS esperan a F3/F6»*). ⇒ **ese `redirectUri` apunta a
un host que todavía no existe**, y sin él el *authorization code flow* no puede
completarse: el navegador tiene que poder volver.

Y arrastra más de lo que parece:

| Para exponer hace falta | Estado |
|---|---|
| `listenerClass: external-stable` (LoadBalancer) | ⬜ trivial, un campo |
| Que el LB tome la IP reservada `trino-lb` (34.78.181.113) | ⬜ `[confirmar]` cómo se fija con el listener-operator |
| Un **certificado público** para `trino.paladio.io` | 🔴 **hoy el TLS es el `autoTls` de Stackable — una CA propia.** Un navegador lo rechaza |

⇒ **F3·b (OIDC) no es una fase de identidad: es media F6.**

### ✅ H3 · `trino-junction` está listo para JWT, sin tocar nada

```
serviceAccounts     : true      ← client credentials
standardFlowEnabled : false     ← no es de navegador, correcto
```

Y ya sabemos que emite tokens válidos: es con él con quien se probó el 401/403 de la cara
en F2·a.

### ⚠️ H4 · Al activar autenticación **pierdo la vía por la que he estado probando**

Todos los gates de F1 y F2 se corrieron con `curl -H 'X-Trino-User: admin'` desde dentro
del pod. **Esa cabecera deja de bastar en cuanto haya un authenticator.** No es un
problema de diseño; es que **el rollback tiene que estar decidido antes**, porque el
síntoma de equivocarse es *no poder entrar a arreglarlo*.

> **Lo que NO es un riesgo, y el runbook avisaba de ello:** *«añadir autenticación afecta a
> todos los clientes, incluido el que ya funcionaba… comprueba que la ingesta de
> OpenMetadata sigue viva»*. **No aplica aquí:** la ingesta de OM habla con el Trino de la
> **VM** (`docker-compose`), que es otro despliegue. Este cluster **no tiene ningún cliente
> externo todavía** — y eso hace F3 excepcionalmente barata de equivocar.

---

## 1 · La partición: F3·a y F3·b

| | Qué | Requisitos | Prueba |
|---|---|---|---|
| **F3·a** · **JWT** | máquinas: Junction, y mañana BI/Stardog | **ninguno nuevo** — el cluster ya tiene TLS y el emisor es Keycloak | **completa, sin exponer nada** |
| **F3·b** · **OIDC** | personas, por navegador | **exposición + certificado público** (H2) | sólo end-to-end con un navegador de verdad |

**El orden es F3·a → F3·b, y no es preferencia:** F3·a se prueba entera hoy y **cierra el
motor** (deja de aceptar peticiones sin identidad), que es el 90 % del valor de F3. F3·b
añade la experiencia humana y depende de infraestructura de F6.

> ⚠️ **Y un matiz que evita una expectativa falsa:** con `OAUTH2` configurado, Trino
> maneja los JWT él mismo — pero **eso no significa que F3·a necesite OAUTH2**. `JWT` es
> un authenticator independiente y se puede activar solo. Se hace así **a propósito**: una
> variable por fase.

---

## 2 · F3·a — JWT, la mitad que se cierra hoy

### La configuración

Por `configOverrides`, igual que en F1 (H1):

```yaml
coordinators:                  # el authenticator es SÓLO del coordinador
  configOverrides:
    config.properties:
      http-server.authentication.type: "JWT"
      # El JWKS de Keycloak. Trino lo descarga y rota solo — no se transcriben claves.
      http-server.authentication.jwt.key-file: "https://charming-consideration-production.up.railway.app/realms/lakehouse/protocol/openid-connect/certs"
      # De qué claim sale el usuario. En Keycloak, para un service account, `azp`
      # lleva el client_id; `preferred_username` lleva `service-account-<id>`.
      http-server.authentication.jwt.principal-field: "azp"     # [confirmar]
```

> ### ✅ `[confirmar]` del `principal-field` — **CERRADO, medido contra tokens reales**
>
> Es el campo que más cuesta si se elige mal: el principal que salga de aquí **es** el
> usuario dentro de Trino, y por tanto **lo que verá OPA en F4**. Elegirlo mal no rompe
> F3 —autenticar funciona igual— pero **desplaza el problema a F4**, donde el síntoma
> será *«la política no encuentra al usuario»*.
>
> | Claim | `trino-junction` | `lakekeeper-trino` |
> |---|---|---|
> | **`azp`** | **`trino-junction`** | **`lakekeeper-trino`** |
> | `preferred_username` | `service-account-trino-junction` | `service-account-lakekeeper-trino` |
> | `sub` | uuid opaco | uuid opaco |
>
> ⇒ **`azp` es el correcto**: da el `client_id` limpio, que es **exactamente el mismo
> `principal_id` que ya usa la cadena de grants de Index** (`principal_grants.principal_id`
> = `lakekeeper-trino`). Un solo vocabulario de identidad de punta a punta.
> `preferred_username` metería el prefijo `service-account-` y obligaría a traducir.

> ### 🔴 Y un riesgo que salió al medir: **`aud: account`**
>
> Los tokens de service account de Keycloak traen `aud: account` — la audiencia por
> defecto, que **no dice nada de Trino**.
>
> ⇒ **NO activar `http-server.authentication.jwt.required-audience` sin antes crear un
> *audience mapper* en Keycloak.** Si se activa a ciegas, **Trino rechaza todos los
> tokens** y el síntoma es un 401 idéntico al de «no mandaste token» — o sea, el peor
> tipo de fallo: el que se diagnostica en la dirección equivocada.
>
> Se deja **sin `required-audience`** en F3·a a propósito (el emisor ya está acotado por
> el JWKS del realm), y se anota como endurecimiento para cuando haya clientes externos.

### 🏁 F3·a EJECUTADA — 2026-08-06 · todos los gates verdes

| Gate | Resultado |
|---|---|
| ① `/v1/info` sin token | **200** — ⚠️ y es **CORRECTO**, ver abajo |
| ② ⭐ `X-Trino-User: admin` + `POST /v1/statement` | **401** — la cabecera que valía hasta hoy **ya no vale** |
| ③ ⭐⭐ query con token de `trino-junction` | **`[[3]]`** |
| ④ ⭐ token basura | **401**, **no 500** |
| ⑤ ⭐⭐ `SELECT current_user` | **`trino-junction`** |
| ⑥ los datos reales siguen | `[[1,"norte",10.5],…]` |

> ### ⑤ es el gate de oro, y confirma la decisión del `principal-field`
>
> `current_user` devuelve **`trino-junction`** — el `client_id` limpio, **no**
> `service-account-trino-junction`. ⇒ el principal que verá **OPA en F4** es
> literalmente el mismo `principal_id` que ya usan los grants de Index
> (`principal_grants.principal_id`). **Un solo vocabulario de identidad de punta a
> punta**, que era el objetivo de elegir `azp`.

> ### 🔴 Corrección al gate ①: `/v1/info` es PÚBLICO por diseño
>
> Este approach lo puso como *«sin token → 401»*. **Es falso, y menos mal:** `/v1/info`
> es deliberadamente anónimo en Trino porque **es lo que usan los readiness probes de
> Kubernetes**. Si exigiera token, los pods nunca pasarían a `Ready` y el cluster se
> caería solo al activar la autenticación.
>
> ⇒ **El gate de «está cerrado» NO es `/v1/info`: es `/v1/statement`** — ejecutar. Y ése
> sí devuelve 401 (gate ②). Un gate que apunta al endpoint equivocado habría reportado
> «la autenticación no se aplicó» con la autenticación perfectamente aplicada.

### Los gates — y el negativo va primero

```bash
# ① ⭐ NEGATIVO: sin token → 401
kubectl exec -n trino <pod> -- curl -sk -o /dev/null -w '%{http_code}\n' https://localhost:8443/v1/info
#   antes: 200 · esperado ahora: 401.  Un 200 aquí = el authenticator NO está puesto.

# ② ⭐ NEGATIVO: la cabecera que valía hasta hoy YA NO vale
kubectl exec -n trino <pod> -- curl -sk -o /dev/null -w '%{http_code}\n' \
  -H 'X-Trino-User: admin' -X POST --data-binary 'SELECT 1' https://localhost:8443/v1/statement
#   esperado: 401.  Es el gate que prueba que se cerró de verdad y no sólo se añadió una opción.

# ③ con token de `trino-junction` → 200
curl -sk -H "Authorization: Bearer $TOK" https://localhost:8443/v1/info

# ④ ⭐⭐ y una QUERY DE VERDAD con ese token, contra el canario de F2
curl -sk -H "Authorization: Bearer $TOK" -X POST --data-binary \
  'SELECT count(*) FROM carbon."main.default".ds_e02e8ddf21764e50a491deb201196765' \
  https://localhost:8443/v1/statement
#   esperado: 3.  ①-③ pasan con un motor que autentica y no ejecuta — es la lección de F1.

# ⑤ ⭐ un token EXPIRADO o de otro realm → 401, no 500
```

> **⑤ no es paranoia.** Un authenticator que devuelve 500 ante un token malo está
> filtrando su estado interno y, peor, es indistinguible de una caída. La diferencia
> entre *«te rechazo»* y *«me he roto»* es la que permite operar.

### La vía de escape, decidida ANTES (H4)

```bash
kubectl edit trinocluster carbon -n trino     # quitar el configOverride
# o, si el cluster no responde en absoluto:
kubectl delete -f infra/gke/f1-trino.yaml && kubectl apply -f infra/gke/f1-trino.yaml
```
**No hay estado que compensar** — es la propiedad que hace barato equivocarse aquí, y la
razón por la que F3·a se hace ahora y no cuando haya clientes.

---

## 3 · F3·b — OIDC, y lo que arrastra

### La configuración, con la forma verificada contra el CRD

```yaml
---
apiVersion: authentication.stackable.tech/v1alpha1
kind: AuthenticationClass
metadata:
  name: carbon-keycloak
spec:
  provider:
    oidc:
      hostname: charming-consideration-production.up.railway.app
      port: 443
      rootPath: /realms/lakehouse/
      principalClaim: preferred_username     # personas, no service accounts
      scopes: ["openid"]
      providerHint: Keycloak                 # el enum del CRD lo contempla
      tls:
        verification:
          server:
            caCert:
              webPki: {}                     # Railway sirve un cert público
---
# y en el TrinoCluster:
clusterConfig:
  authentication:
    - authenticationClass: carbon-keycloak
      oidc:
        clientCredentialsSecret: trino-oidc-secret    # claves: clientId · clientSecret
```

### Y los tres prerrequisitos que NO son de identidad

1. **`listenerClass: external-stable`** — pasa el Service a LoadBalancer.
2. **La IP reservada.** `trino-lb` (34.78.181.113) ya existe y `trino.paladio.io` ya
   resuelve a ella *(cerrado en F0)*. `[confirmar]` cómo se le fija al listener-operator —
   probablemente una anotación en el Service.
3. 🔴 **Un certificado público.** El `serverSecretClass: tls` de hoy es la **CA propia** de
   Stackable: vale entre pods, y **un navegador lo rechaza**. Hace falta ACME/cert-manager,
   o terminar TLS en un balanceador delante.

> **⇒ Recomendación: F3·b se ejecuta CON F6, no antes.** Montar exposición y certificados
> para probar un login, y volver a montarlos para el Gateway, es hacer dos veces el mismo
> trabajo — y F6 necesita exactamente lo mismo.

---

## 4 · Lo que F3 cambia para las fases siguientes

| | |
|---|---|
| **F4 (OPA)** | El principal que salga del authenticator **es** el sujeto de las políticas. H1 del `principal-field` deja de ser cosmético |
| **F2** | ⚠️ El catálogo **no cambia**: la identidad *Trino → catálogo* (`lakekeeper-trino`) es el puesto 3 y es independiente de quién entre. F3 toca los puestos **1 y 2** |
| **Los gates de F1/F2** | Hay que **reescribirlos con token**. Lo que hoy es `X-Trino-User: admin` pasa a ser `Authorization: Bearer` — y es una mejora: los gates empiezan a ejercitar el camino real |

---

## 5 · Las decisiones antes de ejecutar

1. **¿Se parte F3 en a/b como propone §1?** Recomendación: **sí** — F3·a cierra el motor
   hoy y sin infraestructura nueva; F3·b va con F6.
2. **¿`principal-field` = `azp`?** Es lo que hace que el principal de una máquina sea su
   `client_id` (`trino-junction`) y no `service-account-trino-junction`. `[confirmar]`
   contra un token real antes de aplicar.
3. **¿Se acepta que los gates de F1/F2 se reescriban con token?** Es consecuencia, no
   coste: hoy prueban un camino que dejará de existir.

---

*Cruza con: [../runbooks/trino-absorcion.md](../runbooks/trino-absorcion.md) (§5, que esto
corrige en H1 y H2) · [trino-first-viraje.md](trino-first-viraje.md) · el §5 del runbook
sobre **las cinco identidades** (F3 toca los puestos 1 y 2).*
