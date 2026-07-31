# Políticas de autorización del warehouse (Cedar)

Políticas [Cedar](https://www.cedarpolicy.com/) para el catálogo Lakekeeper.
Approach y decisión: [warehouse-authorization.md](../../../docs/architecture/warehouse-authorization.md).

## Por qué viven en el repo

Porque **una política en un fichero es una decisión legible en un diff**. Se revisa como
cualquier otro cambio, se despliega con el código, y se puede razonar sin consultar el
estado de un servicio. La alternativa —OpenFGA— guarda los permisos como un grafo de
relaciones en un store: estado opaco que no aparece en ninguna revisión.

Es la misma disciplina que los cinco trinquetes de la plataforma: la regla se ve en la
revisión.

## Estado: **escritas, NO activas**

El catálogo corre con `authz-backend: allow-all`. Estas políticas no están en vigor.

Activarlas es la Fase C del approach, y **no es un paso trivial**: mal hecho deja el
warehouse inaccesible para los servicios.

## Antes de activar

**1 · Identidades separadas (Fase A).** Hoy `ml-runner`, `duck-server` y
`warehouse-writer` comparten un solo service account (`lakekeeper-ml-runner`). Sin
identidades propias no hay nada que autorizar de forma distinta. Crear en Keycloak:

```
lakekeeper-warehouse-writer
lakekeeper-duck-server
lakekeeper-operator
```

Y obtener el id real de cada una — **con las credenciales de ese servicio**:

```
GET /management/v1/whoami  →  {"id": "oidc~<uuid>", "user-type": "application"}
```

Sustituir los `REEMPLAZAR-ID-DE-…` de `warehouse.cedar`.

**2 · Validar los nombres de acción.** Están inferidos del schema documentado, no
verificados contra la instalación (ver la cabecera del `.cedar`). Una acción inexistente
que Cedar ignore en vez de rechazar convierte un `forbid` en decoración.

**3 · Activar y verificar en positivo Y en negativo.**

```
LAKEKEEPER__AUTHZ_BACKEND=cedar
LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES=<ruta a este directorio>
```

- [ ] `warehouse-writer` **escribe** (facade-smoke en verde)
- [ ] `duck-server` **lee**
- [ ] `duck-server` **NO puede commitear** ← sin esta, sólo has cambiado una variable

Esa última no es ceremonia: en esta misma línea de trabajo, un token que decía
`read-only` resultó escribir, y sólo se supo al intentarlo.

**Rollback:** volver a `allow-all` es una variable de entorno.
