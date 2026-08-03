# Runbook · Encender la cara Iceberg REST de Index Catalog (C5 · N·3a)

> **Estado del código: HECHO e INERTE.** Lo que queda es infraestructura, y el
> orden importa más que los pasos. Ancla: [index-catalog-sota.md](../architecture/index-catalog-sota.md) §6·C5.
>
> ⚠️ **La frase que resume el riesgo:** *mientras los motores puedan seguir
> apuntando a Lakekeeper directamente, esta puerta es una puerta con la pared al
> lado.* Encenderla sin cerrar la red no gobierna nada — sólo añade un camino más.

---

## 0 · Lo que ya está construido

| Pieza | Qué hace |
|---|---|
| `app/api/iceberg/v1/[...path]` | La superficie. Un despachador, no un endpoint por operación |
| `lib/governance/catalog-route.ts` | Traduce ruta+método → operación gobernada. **Lo que no sabe traducir, no lo sirve** |
| `lib/governance/catalog-principal.ts` | Valida el token **de Keycloak** (firma contra JWKS). No emitimos identidad |
| `lib/governance/catalog-authz.ts` | Decide con C3, registra con C2, resuelve la cadena de C1 |

**Se enciende con una variable, y por defecto la cara devuelve 404:**

```bash
ENABLE_INDEX_REST_CATALOG=true
```

---

## 1 · El orden. No es negociable

```
① Fase A: identidades separadas en Keycloak      ← sin esto no hay a quién autorizar
② Poblar la cadena de C3 para esas identidades   ← sin grants, la puerta niega TODO
③ Encender la cara REST (ENABLE_INDEX_REST_CATALOG)
④ Repuntar UN motor a la cara nueva              ← canario
⑤ ⭐ CERRAR LA RED a Lakekeeper                  ← aquí, y no antes, empieza a gobernar
```

**Por qué ⑤ va al final:** si se cierra la red antes de que la cara funcione, todo
el warehouse queda inaccesible de golpe — writer incluido. Y por qué no puede
quedarse sin hacer: sin ⑤, un motor con credenciales de catálogo sigue teniendo
el camino viejo abierto.

> ⚠️ **Aviso sobre ②:** la puerta es **fail-closed**. En cuanto un motor apunte
> aquí, todo lo que no tenga grant explícito deja de funcionar. Poblar la cadena
> **antes** no es opcional; es la diferencia entre un canario y una caída.

---

## 2 · Paso ④ — el canario

El candidato es **Trino**, por dos razones: ya habla Iceberg REST con OAuth2
contra Keycloak (no hay que enseñarle nada nuevo), y **sirve a OpenMetadata, no
al camino principal de Carbon** — si se rompe, no cae producto.

En [`infra/openmetadata/trino/catalog/lakehouse.properties`](../../infra/openmetadata/trino/catalog/lakehouse.properties):

```properties
# antes: iceberg.rest-catalog.uri=https://heroic-victory-…/catalog
iceberg.rest-catalog.uri=https://<carbon>/api/iceberg
```

El resto de la configuración **no cambia**: el token lo sigue pidiendo a
Keycloak, porque Index Catalog acepta exactamente los mismos.

**Gate del canario:**
- [ ] `SHOW SCHEMAS` sigue listando lo mismo;
- [ ] una tabla con grant se lee;
- [ ] **una tabla SIN grant devuelve 403** ← sin esta, sólo has cambiado una URL;
- [ ] el intento denegado aparece en `access_events` con su razón.

---

## 3 · Paso ⑤ — cerrar la red

**Lakekeeper deja de ser alcanzable desde fuera; sólo Carbon habla con él.**

En Railway, el servicio de Lakekeeper: quitar el dominio público y dejarlo sólo
en la red privada del proyecto. Los tres clientes internos (`warehouse-writer`,
`duck-server`, y Carbon) pasan a resolverlo por su nombre privado.

⚠️ **Los que se olvidan, y rompen de formas distintas:**

| Quién | Síntoma si se olvida |
|---|---|
| **La VM de OpenMetadata** (Trino) | está FUERA de Railway ⇒ pierde el catálogo entero. Es el que obliga a decidir: o entra por la cara REST (paso ④) o necesita una vía explícita |
| `duck-server` | el SQL Editor deja de resolver tablas |
| `warehouse-writer` | **toda escritura muere**, y el síntoma parece del writer |
| Los scripts de operación (`warehouse-infra-probe`, gates) | dejan de correr desde local — hay que decidir si eso es aceptable o hace falta un túnel |

**Prueba de que se cerró de verdad**, y es la única que vale:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://heroic-victory-production-41dd.up.railway.app/health
# esperado: fallo de conexión / 000 — NO un 200
```

Un `200` ahí significa que la puerta sigue teniendo la pared al lado.

---

## 4 · Rollback

Cada paso se deshace solo y en orden inverso:

| Falla en… | Deshacer |
|---|---|
| ⑤ | volver a exponer el dominio de Lakekeeper (1 clic) |
| ④ | devolver la URI del catálogo de Trino a Lakekeeper |
| ③ | `ENABLE_INDEX_REST_CATALOG=false` → la cara vuelve a devolver 404 |
| ② | los grants son filas: se borran |
| ① | las identidades nuevas conviven con la vieja; nada obliga a usarlas |

---

## 5 · Lo que este runbook NO cubre

- **El vending de credenciales acotadas** (`N·3b`): bloqueado por la Temp-Credentials
  API de R2 ([lakekeeper#1630](https://github.com/lakekeeper/lakekeeper/issues/1630)).
  La cara autoriza `X-Iceberg-Access-Delegation` y lo reenvía; lo que Lakekeeper
  devuelva es asunto suyo.
- **El filtrado por tabla en `listTables`**: hoy se autoriza la operación a nivel de
  namespace y la respuesta se reenvía entera. Filtrar tabla a tabla es correcto y
  cuesta una consulta por lote — entra cuando haya grants de verdad que filtrar.
- **Activar Cedar** en Lakekeeper: es la defensa en profundidad de la frontera de
  almacenamiento, y va por su propio approach ([warehouse-authorization.md](../architecture/warehouse-authorization.md)).
