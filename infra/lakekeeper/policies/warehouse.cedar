// ═══════════════════════════════════════════════════════════════════════════════
// LA AUTORIZACIÓN DEL WAREHOUSE — políticas Cedar para Lakekeeper.
//
// Contexto: docs/architecture/warehouse-authorization.md (P2).
//
// Por qué ficheros y no un grafo en un store: **una política en el repo es una
// decisión legible en un diff**. Se revisa como cualquier otro cambio, se despliega
// con el código y se puede razonar sin consultar el estado de un servicio. Es la
// misma disciplina que los cinco trinquetes: la regla se ve en la revisión.
//
// ── Modelo mental ─────────────────────────────────────────────────────────────
// Cedar es DENY-BY-DEFAULT: lo que no se permite explícitamente, se niega. Y un
// `forbid` gana SIEMPRE sobre cualquier `permit`, sin importar el orden.
//
// Jerarquía de recursos:  Server → Project → Warehouse → Namespace → Table
// Principales:            <provider>~<subject>, p.ej. oidc~<uuid-del-service-account>
//
// ── ⚠️ ANTES DE ACTIVAR ───────────────────────────────────────────────────────
// Los IDs de abajo son PLACEHOLDERS. Cada servicio debe tener su PROPIA identidad
// en Keycloak (hoy los tres comparten `lakekeeper-ml-runner`), y su id real se
// obtiene llamando a `/management/v1/whoami` CON LAS CREDENCIALES DE ESE SERVICIO:
//
//     GET /management/v1/whoami  →  {"id": "oidc~<uuid>", "user-type": "application"}
//
// Sustituir aquí. Un id equivocado no da error de sintaxis: da un servicio que
// deja de funcionar — o peor, uno que sigue funcionando por la razón equivocada.
//
// ── ⚠️ QUÉ ESTÁ VERIFICADO Y QUÉ NO ───────────────────────────────────────────
// Estas políticas se escribieron contra el schema DOCUMENTADO de Lakekeeper, no
// contra la instalación viva: la Management API no expone el catálogo de acciones
// de Cedar (es del authorizer, y con `allow-all` no hay authorizer cargado), así
// que no hay forma de validar los nombres hasta activarlo.
//
// ── ✅ NOMBRES VALIDADOS CONTRA EL SCHEMA (2026-08-03) ────────────────────────
// Se contrastaron con la documentación del authorizer Cedar de Lakekeeper. **Dos
// de los nombres inferidos estaban MAL**, y los dos se han corregido abajo:
//
//   ✅ entidades           Server · Project · Warehouse · Namespace · Table · View
//                          · User · Role · UserDerivedAttributes
//   ✅ grupos existentes   Project{Describe,Modify,}Actions · RoleActions
//                          Warehouse{Describe,Modify,}Actions
//                          Namespace{Describe,Modify,}Actions
//                          Table{Describe,Select,Modify,}Actions
//                          View{Describe,Select,Modify,}Actions
//   ❌ `NamespaceSelectActions`  NO EXISTE — un namespace se DESCRIBE, no se
//                          selecciona. Retirado del permit de duck-server.
//   ❌ `GetTableCredentials`     NO EXISTE — **no hay acción propia para el vending**.
//                          Ver §4: el `forbid` que lo usaba no protegía nada.
//
// ⚠️ Sigue SIN validar contra la INSTALACIÓN viva: con `allow-all` no hay
// authorizer cargado, así que la Management API no expone el catálogo de acciones
// (y el servidor tampoco publica OpenAPI — comprobado: 404 en las cuatro rutas
// habituales). Al activar Cedar, el primer gate es negativo: **que duck-server NO
// pueda commitear.** Sin esa comprobación sólo se ha cambiado una variable.
// ═══════════════════════════════════════════════════════════════════════════════


// ─────────────────────────────────────────────────────────────────────────────
// 1 · warehouse-writer — ESCRIBE. Es el único que puede.
//
// Crea tablas, commitea snapshots y las suelta. Es el proceso que la Fase 1 separó
// de ml-runner precisamente para que la llave de escritura no comparta espacio con
// el código que entrena modelos y habla con LLMs externos.
// ─────────────────────────────────────────────────────────────────────────────
permit (
    principal == Lakekeeper::User::"oidc~21a12588-76ec-4da6-bee6-5fef4345d91a",
    action in [Lakekeeper::Action::"WarehouseActions"],
    resource is Lakekeeper::Warehouse
)
when { resource.name == "lakehouse" };

permit (
    principal == Lakekeeper::User::"oidc~21a12588-76ec-4da6-bee6-5fef4345d91a",
    action in [Lakekeeper::Action::"NamespaceActions"],
    resource is Lakekeeper::Namespace
)
when { resource.warehouse.name == "lakehouse" };

permit (
    principal == Lakekeeper::User::"oidc~21a12588-76ec-4da6-bee6-5fef4345d91a",
    action in [Lakekeeper::Action::"TableActions"],
    resource is Lakekeeper::Table
)
when { resource.warehouse.name == "lakehouse" };


// ─────────────────────────────────────────────────────────────────────────────
// 2 · duck-server — LEE. Y nada más.
//
// Es el motor de consulta. Su DML va por la puerta (Junction), no por el catálogo,
// así que NO necesita commitear. Ya lleva una credencial de R2 de sólo lectura
// (perímetro §B); esto es la mitad lógica de esa misma decisión: aunque mañana
// alguien le diera una llave de escritura, el catálogo seguiría negándole el commit.
//
// `SelectActions` / `DescribeActions` son los grupos de LECTURA. Deliberadamente NO
// se le conceden `ModifyActions` ni `Actions` (que lo incluye todo).
// ─────────────────────────────────────────────────────────────────────────────
permit (
    principal == Lakekeeper::User::"oidc~c3219179-5134-4f44-94e3-0afdb32f7af8",
    action in [
        Lakekeeper::Action::"WarehouseDescribeActions",
        // ⚠️ Aquí había un `NamespaceSelectActions` que NO EXISTE (validado contra
        // el schema el 2026-08-03): Namespace sólo tiene Describe / Modify /
        // Actions. Un namespace no se «selecciona» — se describe.
        Lakekeeper::Action::"NamespaceDescribeActions",
        Lakekeeper::Action::"TableDescribeActions",
        Lakekeeper::Action::"TableSelectActions",
        Lakekeeper::Action::"ViewDescribeActions",
        Lakekeeper::Action::"ViewSelectActions"
    ],
    resource
)
when { resource has warehouse && resource.warehouse.name == "lakehouse" };

// El cinturón: aunque una regla futura se lo concediera por error, esto gana.
// En Cedar un `forbid` prevalece sobre cualquier `permit`.
forbid (
    principal == Lakekeeper::User::"oidc~c3219179-5134-4f44-94e3-0afdb32f7af8",
    action in [
        Lakekeeper::Action::"CommitTable",
        Lakekeeper::Action::"DropTable",
        Lakekeeper::Action::"WriteTableData",
        Lakekeeper::Action::"DeleteWarehouse"
    ],
    resource
);


// ─────────────────────────────────────────────────────────────────────────────
// 2-bis · ⭐ index-catalog — LA CARA. El único motor externo que habla aquí.
//
// `oidc~bc8c8a9e-…` es la identidad con la que la cara Iceberg REST de Index
// Catalog (app/api/iceberg/v1) reenvía lo que YA ha autorizado. No es un motor:
// es la puerta. Lo que llega por ella ya pasó por los grants de C3 y dejó fila
// en `access_events`.
//
// Sólo LECTURA, y es deliberado: hoy ningún escritor pasa por la cara —
// `warehouse-writer` commitea directo desde Railway. El día que el write arm
// nativo entre por aquí, esto se amplía **con su propio gate**, no por si acaso.
// Un permiso concedido «para el futuro» es un permiso que nadie sabe cuándo
// empezó a usarse.
// ─────────────────────────────────────────────────────────────────────────────
permit (
    principal == Lakekeeper::User::"oidc~bc8c8a9e-2557-4d0c-9367-9948a79317ba",
    action in [
        Lakekeeper::Action::"WarehouseDescribeActions",
        Lakekeeper::Action::"NamespaceDescribeActions",
        Lakekeeper::Action::"TableDescribeActions",
        Lakekeeper::Action::"TableSelectActions",
        Lakekeeper::Action::"ViewDescribeActions",
        Lakekeeper::Action::"ViewSelectActions"
    ],
    resource
)
when { resource has warehouse && resource.warehouse.name == "lakehouse" };

forbid (
    principal == Lakekeeper::User::"oidc~bc8c8a9e-2557-4d0c-9367-9948a79317ba",
    action in [
        Lakekeeper::Action::"CommitTable",
        Lakekeeper::Action::"DropTable",
        Lakekeeper::Action::"WriteTableData",
        Lakekeeper::Action::"DeleteWarehouse"
    ],
    resource
);


// ─────────────────────────────────────────────────────────────────────────────
// 2-ter · ⭐⭐ trino — PROHIBIDO AQUÍ. Y ése es el paso ⑤ entero.
//
// Hasta el 2026-08-04 este bloque era un `permit` de lectura, porque Trino
// hablaba directamente con el catálogo. **Ya no**: desde el paso ④ entra por la
// cara de Index Catalog (`app.paladio.io/api/iceberg`), que decide con los
// grants y deja constancia de cada resolución.
//
// Mientras pueda seguir hablando por su cuenta, entra por la puerta **porque se
// lo pedimos, no porque no le quede otra** — y eso no es gobernanza, es una
// convención. Esto lo convierte en lo primero.
//
// ⚠️ Cedar ya es deny-by-default: bastaría con BORRAR su permit. Se deja un
// `forbid` explícito por dos razones, y la segunda es la que importa:
//   · dice en voz alta cuál es la regla, en un diff, para quien la lea dentro
//     de un año;
//   · **gana sobre cualquier `permit` futuro**. El día que alguien depure un
//     problema de OpenMetadata concediéndole acceso «un momento», esto lo
//     impide en vez de dejarlo pasar en silencio.
//
// Su acceso a los datos NO desaparece: pasa a resolverse por la cara, donde su
// grant es «listar todo el workspace, leer sólo `main.default`».
// ─────────────────────────────────────────────────────────────────────────────
forbid (
    principal == Lakekeeper::User::"oidc~4ae04c42-32c1-497f-8549-c9c9aa2417e2",
    action,
    resource
);


// ─────────────────────────────────────────────────────────────────────────────
// 3 · operator — administra. Humanos y scripts de operación.
//
// Es quien corre los censos, aplica P3, cambia el delete-profile. Necesita el
// control-plane entero, y NO se le niega nada aquí: el control de esta identidad es
// que la usen personas, no servicios.
// ─────────────────────────────────────────────────────────────────────────────
permit (
    principal == Lakekeeper::User::"oidc~8cd1e1be-f1df-465d-8de1-466af0486d75",
    action,
    resource
);


// ═══════════════════════════════════════════════════════════════════════════════
// 4 · 🔴 AQUÍ VIVÍA «EL CINTURÓN QUE IMPORTA», Y NO PROTEGÍA NADA.
//
// Había un `forbid` sobre `Lakekeeper::Action::"GetTableCredentials"` para que
// entregar la llave del almacenamiento no se heredara por ser dueño de la tabla
// — el patrón de Databricks, cuyo `EXTERNAL USE SCHEMA` queda FUERA de
// `ALL PRIVILEGES` «para evitar exfiltración accidental».
//
// **Esa acción NO EXISTE.** Validado contra el schema de Cedar de Lakekeeper el
// 2026-08-03: sus grupos son Describe / Select / Modify / (todas) por entidad, y
// **no hay ninguna acción propia para el vending de credenciales**.
// `UpdateStorageCredential` existe, pero es de warehouse y trata de ADMINISTRAR
// la credencial, no de recibirla.
//
// Se retira, y no se sustituye por otra cosa aquí, por lo que el propio fichero
// avisaba en su cabecera: **un `forbid` sobre una acción inexistente es peor que
// no tener nada, porque parece que protege.**
//
// ── ⭐ LA CONSECUENCIA, QUE ES ARQUITECTÓNICA Y NO UN DETALLE ─────────────────
// Lakekeeper **no modela «entregar la credencial» como algo distinto de «leer la
// tabla»**: va dentro de las acciones de lectura. Es decir, en la frontera de
// almacenamiento **no se puede separar “ver la metadata” de “recibir la llave”.**
//
// Y esa es exactamente la regla que Index Catalog SÍ sabe expresar (C5):
//
//     loadTable            → TABLE_READ_PROPERTIES
//     loadTable + delegación → TABLE_READ_PROPERTIES **y** TABLE_READ_DATA
//
// ⇒ **La cara Iceberg REST no duplica a Cedar: expresa una regla que la capa de
// abajo no puede.** Ése es, medido y no argumentado, el motivo de que el punto de
// aplicación tenga que estar arriba. Ver `lib/governance/catalog-authz.ts`.
// ═══════════════════════════════════════════════════════════════════════════════
