# HANDOFF · 2026-08-15 (tarde) — la gobernanza se escribe en SQL

> **Para qué es esto.** La foto autosuficiente para retomar. La sesión cerró **el orden
> acordado entero** (①-⑤), montó el circuito de identidad de punta a punta y llevó el
> plano de permisos hasta el SQL Editor.
>
> ⚠️ **SUPERSEDE a [`handoff-2026-08-15-superficie-y-sujeto.md`](handoff-2026-08-15-superficie-y-sujeto.md)**,
> que lleva marcadas sus cinco afirmaciones caducadas.
>
> **Regla de la casa: cada hecho lleva el comando que lo demuestra.**

---

## 0 · Lo que hay que saber en diez líneas

1. 🏁 **El orden acordado está COMPLETO**: OWNERSHIP · roles en Keycloak con composites ·
   catalog_role dedicado · grants por objeto · la travesía.
2. 🏁 **El circuito de identidad funciona en vivo**: sesión de Clerk → canje RFC 7523 →
   token del realm con la persona, su `clerk_user_id` y sus roles expandidos.
3. 🏁 **La gobernanza se escribe en SQL** y se aplica: `CREATE ROLE`, los tres `GRANT`,
   `GRANT ROLE … TO 'persona'`, `SHOW ROLES` — y **`REVOKE USE SCHEMA` corta de verdad**.
4. ⭐⭐ **El modelo dejó de ser aditivo**: hay travesía (`CATALOG_USE`/`SCHEMA_USE`), como
   Databricks UC y Snowflake.
5. ⛔⛔ **Una estimación por poco cuesta un incidente**: decía 1 afectado, el motor dijo 5,
   incluido el SQL Editor vivo. §2.
6. ⛔⛔ **Se vació el workspace principal y se restauró.** §2. El trinquete que lo vigilaba
   era el equivocado y se sustituyó.
7. 🏁 **Desplegado**: producción pasó de `17178a5` a `67b6a1c` (Environment: Production,
   `BUILD_ID x7o_XDvcYEu5GKAYwAal8`), construido desde el worktree limpio.
8. 🏁 **El carril del editor está VERIFICADO por HTTP**, con sesión real: `CREATE ROLE` creó
   la fila y `SHOW ROLES` devuelve el listado en la pantalla del editor.
9. ⚠️ `.env.local` es de la instancia **dev** de Clerk; el realm federa la **live**. Por eso
   la API de gobernanza da 502 en local. `npm run dev:paladio` es el modo que lo resuelve.
10. ⚠️ El árbol tiene ~30 ficheros sin commitear que son trabajo en curso del owner
    (rediseño de Warehouse, sidebar, integraciones). **No se tocaron.**

---

## 1 · Lo cerrado, con su gate

| | | gate |
|---|---|---|
| 🏁 **G·5·0** | `OWNERSHIP` en el vocabulario — **no implica ningún `*_MANAGE_ACCESS`** | `privilege.test.ts` |
| 🏁 **G·5·1** | Migración: el CHECK de C3 **rechazaba `OWNERSHIP`**; exclusividad por índice | `g5-1`, probado contra la base |
| 🏁 **G·5·2** | El catalog_role **dedicado** | `g5-2`, con control negativo |
| 🏁 **K·4-K·9** | El circuito de identidad: censo · composites · vínculo · JWT grant · canje | `k9`, en vivo |
| 🏁 **G·6·1** | `CATALOG_USE`/`SCHEMA_USE` y la travesía en `decidePrivilege` | 423 tests |
| 🏁 **G·6·2** | La travesía sembrada, **medida con el motor** | `g6-2`, 0 sin travesía |
| 🏁 **G·6·3/4** | El parser entero y el carril en la ruta del editor | `grant-sql*.test.ts` |
| 🏁 **G·6·5** | **El flujo SQL completo, en vivo** | `g6-5`, VERDE |

**423 tests** en `lib/governance` · `tsc` limpio.

---

## 2 · ⭐ Los hallazgos que ordenan lo que queda

1. ⛔⛔ **Un instrumento que reimplementa lo que mide, mide su propia reimplementación.**
   `g6-0` estimó el radio de daño con las implicaciones escritas a mano: dijo **1**.
   `g6-2`, preguntando a `decidePrivilege` sobre la cadena real, dijo **5** — y entre ellos
   `lakekeeper-spark-editor`, el único actor vivo. Desplegar con el primero habría roto el
   SQL Editor. *(Ya había pasado en M3·F0 con los reconocedores privados de la route.)*

2. ⛔⛔ **Una regla de limpieza correcta puede tener una premisa falsa.** Se borraron de
   `workspace_members` las cuentas «que la instancia live de Clerk no conoce». La regla era
   razonable; el hecho es que **el workspace principal pertenece a una organización de la
   instancia de DESARROLLO**, así que esas cinco eran *todos* sus miembros. La app empezó a
   dar 404. ⇒ Lo que salva no es afinar el criterio, es **vigilar el daño**:
   `npm run check:workspaces` — *ningún workspace con datos puede quedarse sin miembros*.

3. ⭐⭐ **La travesía no se hereda hacia arriba.** Cada una se busca sobre la sub-cadena
   hasta su contenedor. Si no, un `SCHEMA_USE` en el schema abriría el catálogo *desde
   dentro* y `REVOKE CATALOG_USE` dejaría de cortar — el modelo perdería su único beneficio.

4. ⭐ **Los verbos de gobernanza son baratos porque no son verbos de datos.** `INSERT` es
   caro porque necesita resolución de nombres en la fuente; `CTAS`, porque nacer es un acto
   del catálogo. `GRANT` no necesita ninguna capacidad: no llega al motor.

5. ⭐ **El orden del carril en la ruta es un REQUISITO.** Medido: la gramática de catálogo
   reclama **las tres formas de `SHOW`**. Con el carril detrás, `SHOW ROLES` contestaría un
   error de catálogo. Hay test que rompe si alguien reordena esos dos `if`.

6. ⭐ **`GRANT ROLE … TO 'persona'` no contradice «a roles, no a personas».** Aquella regla
   prohíbe colgar un *privilegio* de una persona; ésta la mete *dentro* del rol, que es el
   mecanismo que la regla presupone.

---

## 2·bis · Lo que se vio al usarlo de verdad (y no salía en ningún test)

### 🏁 El carril funciona con sesión real

`CREATE ROLE data_analyst_role` → `[{role:"data_analyst_role", created:true}]`, y la fila
está en `principal_roles` de `node-development-2` con `created_by` = el usuario. `SHOW ROLES`
devuelve los seis roles con su descripción. **G·6·4 cerrado por la ruta, no por el ejecutor.**

### ⭐⭐⭐ El SÉPTIMO sitio donde vive la lista de verbos: el RESALTADO

`SHOW ROLES` no se pinta como verbo en el editor, y en `CREATE ROLE` sólo se colorea
`CREATE`. La causa está en
[`components/workspace/tabs/editor-carbon/CarbonSqlEditor.tsx`](../../components/workspace/tabs/editor-carbon/CarbonSqlEditor.tsx):
Monaco tiene **su propia lista de keywords** (`CARBON_SQL_MONACO_LANGUAGE` + las sugerencias
de autocompletado, ~línea 249).

Esta sesión contó **seis** sitios que conocen los verbos —`sql-parse`, `DML_VERBS_PERMITIDOS`,
la clasificación del ledger, `WRITE_VERB`, `compensate`, `contract`— y concluyó que la
propagación era el síntoma de tratar el SQL como TEXTO. **Faltaba uno, y es el único que el
usuario ve.** Un verbo que la puerta ejecuta pero el editor no colorea *parece* no existir.

⇒ Añadir los verbos de gobernanza al resaltado es trivial. Lo que no lo es: **ese fichero no
aparece en ningún censo de verbos**, así que el siguiente verbo volverá a olvidarlo.

### ⛔ El rol se crea y la UI no lo enseña

No es un fallo de la UI: `/api/governance` acuña la aserción con la plantilla `keycloak`, que
**sólo existe en la instancia LIVE de Clerk**. En local (claves dev) da *«plantilla
'keycloak': Not Found»* — el error es exacto y la pantalla lo enseña tal cual.

⚠️ Y destapa una **inconsistencia introducida en esta sesión**: hay **dos caminos de
identidad para el mismo plano**. El editor autoriza con el id de sesión de Clerk
directamente; `/api/governance` exige el token del realm. Hoy resuelven al mismo sujeto
cuando ambos existen, pero no es defendible: o se unifican hacia el realm (y el editor deja
de funcionar en local) o se decide que el id de sesión basta y la puerta se simplifica.

---

## 3 · ⛔ Lo que está ABIERTO, por orden de daño

| | |
|---|---|
| ⛔ | **El workspace con los 128 datasets vive en una organización de la instancia DEV** ⇒ ningún usuario live puede entrar. La cadena de identidad apunta a `node-development`, que tiene 0 datasets |
| ⚠️ | **Dos caminos de identidad** para el mismo plano (§2·bis) — inconsistencia introducida hoy |
| ⚠️ | **El resaltado del editor no conoce los verbos de gobernanza** (§2·bis) |
| ⚠️ | **8 principals de servicio se llaman `lakekeeper-*`** y el catálogo es Gravitino. Dos apuntan a motores retirados (`trino` dormido desde el 08-08, `duck-server` fuera del read-path): identidades con grants vivos y sin servicio detrás |
| ⚠️ | **`MANAGE GRANTS` no existe como privilegio delegable** — hoy la autoridad la da `decideGrantAuthority` (OWNERSHIP o `*_MANAGE_ACCESS`), que basta pero no se puede repartir |
| ⚠️ | **La base de control no es reproducible**: 261 migraciones, **sin tracker**, aplicadas manual y selectivamente. Bloquea separar entornos, y es un riesgo mayor que la mezcla que se limpió |
| ⚠️ | **La UI de Roles no está verificada en pantalla** — sólo `tsc` y tests |
| ⚠️ | Los `dedicated:<rol>` van a proliferar: un paquete por rol que reciba un grant explícito. Correcto, pero conviene decidir si la UI los oculta |

---

## 4 · ⏭️ Por dónde seguir

```
①  Los verbos de gobernanza en el RESALTADO del editor      ← trivial, y muy visible
②  Decidir los DOS caminos de identidad (§2·bis)            ← inconsistencia introducida hoy
③  Re-anclar `node-development-2` a una organización LIVE   ← donde están los 128 datasets
④  Atar/desatar paquetes desde la UI de Roles               ← hoy los LEE; crear rol ya escribe
⑤  MANAGE GRANTS como privilegio delegable
⑥  Reconciliar la base de control                           ← desbloquea separar entornos
```

⚠️ ③ es el que más manda: el diseño de tenencia es **correcto** —org ↔ workspace ↔ catálogo,
las ocho con `clerk_org_id` distinto—, pero la organización que contiene los datos vive en la
instancia de DESARROLLO, así que ningún usuario live puede entrar. La cadena de identidad que
se montó apunta a `node-development`, que tiene **0 datasets**.

### Decisiones vigentes, para no repetirlas

- ⭐ **A ROLES, no a personas** — para privilegios. Para membresía, `GRANT ROLE … TO`.
- ⭐ **Keycloak = membresía de rol; Clerk = pertenencia al workspace.**
- ⭐ **El dueño es un ROL**, y `OWNERSHIP` es exclusivo.
- ⭐ **La travesía se IMPLICA desde los agregados**, no se concede una a una (serían 390 filas).
- ⭐ **Carbon SQL sigue siendo Spark SQL ANSI.** De Databricks se toma la *semántica* de la
  travesía, no el dialecto.

---

## 5 · 🪤 Trampas nuevas de esta sesión

| | |
|---|---|
| ⛔⛔ | **Las claves de producción de Clerk están atadas al dominio.** Poner `pk_live_` en `.env.local` rompe el login en `localhost`. El modo correcto es un subdominio real y **puerto 443 obligatorio**: en cualquier otro, el navegador mete el puerto en el `Origin` y Clerk lo rechaza con un mensaje que habla de dominios |
| ⛔⛔ | **`vercel env pull` NO descifra las variables sensibles**: 188 de 198 vuelven vacías |
| ⛔ | **`getUsersByIds` mandaba `user_id[]=`, que Clerk IGNORA** — devolvía una página arbitraria de usuarios. 200, array bien formado, longitud correcta. Nada aguas abajo podía notarlo |
| ⛔ | **`principal_grants` JOINea `principal_role_members`**: un rol SIN MIEMBROS no produce ni una fila, por muchos grants que tenga. Hizo que un gate aprobara sin significar nada |
| ⚠️ | **Los protocol mappers son POR CLIENTE.** El de `clerk_user_id` estaba en `carbon-app` y el token del canje lo emite `carbon-server`: 200, persona y roles… y el claim sin llegar |
| ⚠️ | **Un IdP de brokering no sirve para el canje**: hace falta el tipo dedicado `jwt-authorization-grant`. Escribirle `jwtAuthorizationGrant` al `oidc` se guarda sin error y no habilita nada |
| ⚠️ | **Un control negativo que falla demasiado pronto no distingue nada.** Un probe con un JWT malformado moría en el parseo y contestaba lo mismo antes y después de cada cambio |

---

## 6 · Comandos que se corren

```bash
# el plano de permisos
npx dotenv -e .env.local -- npx tsx scripts/governance/g6-2-travesia-en-vivo.ts
npx dotenv -e .env.local -- npx tsx scripts/governance/g6-5-gate-sql-en-vivo.ts   # el gate
npx dotenv -e .env.local -- npx tsx scripts/governance/g3-acoplamiento-de-roles.ts

# la identidad (KC_ADMIN_* salen de `railway variables --service keycloak --kv`)
KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k4-censo-del-realm.ts
KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k7-jwt-grant-setup.ts
CLERK_SECRET_KEY=sk_live_… … npx tsx scripts/governance/k9-gate-canje-en-vivo.ts <email>

# los trinquetes
npm run check:workspaces      # ningún workspace con datos sin miembros
npm run check:superficie

# en frío
npx vitest run lib/governance          # 423
NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit

# el dev con el dominio real (necesita la línea de hosts, ver el preflight)
npm run dev:paladio
```

---

## 7 · Estado del entorno

- Producción sirve **`67b6a1c`** desde el 08-15 (Environment: Production, construido en el
  worktree limpio `C:/tmp/carbon-deploy`). ⚠️ **Verificar siempre por el CONTENIDO del
  runtime**: sin sesión, Clerk devuelve **404** a cualquier `/api/*` a propósito —también a
  rutas que llevan meses—, así que un 404 ahí **no** significa que la función no propagara.
  El discriminante es la URL directa del deployment, donde sale el 401 real.
- `.env.local` → instancia **dev** de Clerk (las live viven en `.env.paladio`, ignorado).
- Keycloak: realm `lakehouse`, IdP `clerk` (brokering) + **`clerk-grant`** (canje RFC 7523),
  client confidencial `carbon-server` con `oauth2.jwt.authorization.grant.{enabled,idp}`.
- Clerk live: plantilla JWT `keycloak` con `aud` al realm, `lifetime=60s`.
- 7 personas en el realm, vinculadas, con rol y composites expandidos.
- `USER_AUTHZ=enforce` · `PLAN_MANDA=on` · `PLAN_AUDITOR=shadow` en prod.
