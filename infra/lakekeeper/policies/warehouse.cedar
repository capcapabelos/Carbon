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
//   ✅ verificado en la doc   la jerarquía Server→Project→Warehouse→Namespace→Table,
//                             el formato `<provider>~<subject>`, y el patrón de
//                             agrupación `<Recurso><Grupo>Actions` con los grupos
//                             Describe / Select / Modify / (todas)
//   ⚠️ INFERIDO por patrón     los nombres concretos de cada grupo
//   ⚠️ INFERIDO y sin ver      `GetTableCredentials` — la doc lista GetTableMetadata,
//                             ReadTableData, WriteTableData, CommitTable, DropTable,
//                             pero NO nombra la acción de vending. Puede llamarse
//                             de otra forma.
//
// ⇒ **Antes de activar, validar los nombres** contra el schema real (la acción
// `EvaluateCedarPolicies` del servidor existe para probar políticas sin aplicarlas).
// Una acción que no existe en el schema no es un error tipográfico inocuo: si Cedar
// la ignora en vez de rechazarla, un `forbid` deja de proteger **en silencio** — y
// eso es peor que no tenerlo, porque parece que protege.
// ═══════════════════════════════════════════════════════════════════════════════


// ─────────────────────────────────────────────────────────────────────────────
// 1 · warehouse-writer — ESCRIBE. Es el único que puede.
//
// Crea tablas, commitea snapshots y las suelta. Es el proceso que la Fase 1 separó
// de ml-runner precisamente para que la llave de escritura no comparta espacio con
// el código que entrena modelos y habla con LLMs externos.
// ─────────────────────────────────────────────────────────────────────────────
permit (
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-WAREHOUSE-WRITER",
    action in [Lakekeeper::Action::"WarehouseActions"],
    resource is Lakekeeper::Warehouse
)
when { resource.name == "lakehouse" };

permit (
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-WAREHOUSE-WRITER",
    action in [Lakekeeper::Action::"NamespaceActions"],
    resource is Lakekeeper::Namespace
)
when { resource.warehouse.name == "lakehouse" };

permit (
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-WAREHOUSE-WRITER",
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
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-DUCK-SERVER",
    action in [
        Lakekeeper::Action::"WarehouseDescribeActions",
        Lakekeeper::Action::"NamespaceDescribeActions",
        Lakekeeper::Action::"NamespaceSelectActions",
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
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-DUCK-SERVER",
    action in [
        Lakekeeper::Action::"CommitTable",
        Lakekeeper::Action::"DropTable",
        Lakekeeper::Action::"WriteTableData",
        Lakekeeper::Action::"DeleteWarehouse"
    ],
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
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-OPERATOR",
    action,
    resource
);


// ═══════════════════════════════════════════════════════════════════════════════
// 4 · ⭐ EL CINTURÓN QUE IMPORTA — nadie entrega credenciales por herencia.
//
// Patrón tomado de Databricks, que lo tiene bien resuelto: su privilegio
// `EXTERNAL USE SCHEMA` **no está incluido en `ALL PRIVILEGES`** —«para evitar
// exfiltración accidental»— y los dueños de un esquema NO lo tienen por defecto.
//
// Traducido: **ser dueño de una tabla no implica poder entregarla.** Son dos cosas
// distintas y se conceden por separado.
//
// Hoy el vending está apagado (R2 no lo soporta — P1), así que este `forbid` no
// cambia nada observable. Está aquí precisamente por eso: **para que el día que se
// encienda, no lo herede nadie sin decidirlo.** Cuando llegue el connector Gaia-X /
// EDC, se concede a UNA identidad dedicada y sólo sobre lo que se comparte —
// añadiendo un `permit` explícito, que se verá en el diff.
// ═══════════════════════════════════════════════════════════════════════════════
forbid (
    principal,
    action in [Lakekeeper::Action::"GetTableCredentials"],
    resource
)
unless {
    principal == Lakekeeper::User::"oidc~REEMPLAZAR-ID-DEL-WAREHOUSE-WRITER"
};
