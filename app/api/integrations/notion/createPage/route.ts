// app/api/integrations/notion/createPage/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { Client as NotionClient } from '@notionhq/client';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { title, content, parent_id, is_database_item = false, properties } = await req.json();

  if (!title || typeof title !== 'string' || title.trim() === '') {
    return NextResponse.json({ status: "error", message: "El título de la página es obligatorio." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, workspace_id, bot_id') // ⭐ Asegúrate de seleccionar workspace_id
      .eq('user_id', userId)
      .eq('service_type', 'notion')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Notion connection found for this user. Por favor, conecta Notion." }, { status: 200 });
    }

    const notion = new NotionClient({
      auth: connectionData.access_token,
    });

    let parent: any;
    if (parent_id) {
      if (is_database_item) {
        parent = { database_id: parent_id };
      } else {
        parent = { page_id: parent_id };
      }
    } else {
      // ⭐ CORRECCIÓN QUIRÚRGICA: Si no se proporciona parent_id,
      // usa el workspace_id como padre de la página de nivel superior.
      // La API de Notion espera { page_id: ID } o { database_id: ID } para un parent.
      // Si quieres crear una página de "alto nivel" directamente en el workspace
      // la API de Notion lo maneja implícitamente cuando no se especifica un page_id o database_id,
      // pero esto está relacionado con cómo se instaló la integración (puedes crear páginas en la "raíz" del bot).
      // Sin embargo, el error "body.parent.page_id should be defined" indica que Notion no asume un parent por defecto.
      // La forma más robusta es que el LLM siempre intente proporcionar un parent_id.
      // O, como fallback si no se proporciona, que se cree como una subpágina de una página específica que ya tienes para el bot.
      // Para este caso, dado el error, asumimos que necesitas un parent explícito.
      // Si el LLM no da un parent_id, significa que es una página "suelta" en el espacio de trabajo del bot.
      // La API de Notion a veces necesita que se use el 'block_id' de una página existente como 'parent.page_id'.
      // Para una página de nivel superior que el bot puede crear, a menudo el bot ya tiene acceso a una "home page" o similar.
      // Sin embargo, si queremos crear una página 'top-level' sin un parent_id,
      // la API actual de Notion (v1) no tiene un `{ workspace: true }` directo.
      // La forma de hacerlo es si tu integración tiene permiso para crear páginas de nivel superior
      // y la API lo permite sin un parent_id, pero el error indica lo contrario.

      // La solución más directa, si el LLM no da un parent_id y NO es un item de base de datos,
      // es pedir al LLM que *siempre* proporcione un parent_id para las páginas que no son de BD.
      // O, como alternativa forzosa, puedes definir una "página raíz por defecto" para tu bot.
      // Por ahora, y basándonos en el error, el LLM DEBE proporcionar un parent_id.
      // Si quieres un fallback, podemos intentar usar el 'workspace_id' pero la API no lo toma así directamente para 'parent'.

      // Revisando la documentación de Notion:
      // Cuando creas una página, `parent` es OBLIGATORIO.
      // Puede ser `page_id` o `database_id`.
      // Si no hay `parent_id` en la llamada, es porque el LLM no lo ha generado.
      // Por lo tanto, si `parent_id` es nulo, la herramienta `createNotionPage` debería requerirlo,
      // o el LLM debería preguntar al usuario dónde quiere crearla.

      // Para solucionar el error reportado, si `parent_id` no se envía, el `parent` sigue siendo `undefined`.
      // La línea `parent: parent || { page_id: connectionData.bot_id }` intentaba un fallback,
      // pero `connectionData.bot_id` no es un `page_id` válido para el parent.

      // Vamos a obligar a que `parent_id` sea `required` en la Tool si `is_database_item` es false,
      // o a que el LLM siempre lo pregunte.
      // Mientras tanto, para que esto funcione: si no hay `parent_id` en el input,
      // necesitamos lanzar un error O que el LLM siempre lo proporcione.

      // ⭐ SOLUCIÓN TEMPORAL/FORZOSA (para que no falle): Si no hay parent_id,
      // podrías forzar que el LLM lo pida, o devolver un error.
      // Pero si queremos que el bot "simplemente cree una página",
      // la API de Notion v1 REQUIERE un padre.
      // Podrías tener un `NOTION_DEFAULT_PARENT_PAGE_ID` en tus ENV.
      // Por ahora, el error nos dice que la propiedad `parent` *nunca* puede ser `undefined`.
      // La línea `parent: parent || { page_id: connectionData.bot_id }` es el problema,
      // ya que `connectionData.bot_id` no es un Page ID para "parent".

      // La forma correcta de crear una página de "primer nivel" vinculada a tu bot
      // es especificando `parent: { type: "workspace" }`, pero esto solo funciona
      // si la integración se instaló con el permiso "insert content" en el workspace.
      // Sin embargo, la API de Notion v1 no tiene directamente un `type: "workspace"`.
      // El "parent" es el ID de la página que seleccionaron para instalar el bot.

      // La mejor estrategia:
      // 1. Que el LLM siempre pida dónde crear la página (un parent_id).
      // 2. Si el LLM no da un parent_id, se devuelve un error al usuario indicando que necesita uno.
      // 3. Opcional: Tener una "página raíz" predefinida en Notion para tu bot y usar su ID como fallback.

      // Dado el error "body.parent.page_id should be defined", tu `parent` está llegando como `undefined` al payload final.
      // Esto se da porque `parent_id` es nulo y `connectionData.bot_id` no es un `page_id` válido para este contexto de `parent`.

      // Vamos a corregir la línea que construye el `parent` para que siempre tenga un objeto válido.
      // Si `is_database_item` es `true` pero `parent_id` es nulo, es un error del LLM.
      // Si `is_database_item` es `false` y `parent_id` es nulo, también es un error del LLM.
      // El LLM necesita un `parent_id` explícito para `createNotionPage`.
      // Volviendo a la definición de la herramienta: `parent_id` es opcional, lo que permite que el LLM lo omita.

      // Para solventar el error actual y mantener 'parent_id' opcional en la tool,
      // necesitamos un fallback robusto. Si no se proporciona `parent_id`, y no es una base de datos,
      // **deberías pedir al usuario un `parent_id` o devolver un error.**
      // La única forma de crear una página "root" es si la integración está diseñada para ello,
      // pero el error indica que Notion no acepta un `parent: undefined`.

      // Solución más simple para el error actual: Forzar un error si no se da `parent_id`
      // y no es un item de base de datos, o si `is_database_item` es true pero sin `parent_id`.

      if (!parent_id) {
        // Si no hay parent_id, y no es un item de base de datos (donde properties define el parent),
        // o si es un item de base de datos pero aún así falta el parent_id...
        return NextResponse.json({ status: "error", message: "Para crear una página en Notion, necesito el ID de la página o base de datos padre. Por favor, especifica dónde quieres crearla." }, { status: 400 });
      }
    }

    const children = content ? [{
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{
          type: 'text',
          text: { content: content },
        }],
      },
    }] : [];

    const createPagePayload: any = {
      parent: parent, // 'parent' ya está definido o se lanzó un error
      properties: {
        title: [
          {
            text: {
              content: title,
            },
          },
        ],
      },
      children: children,
    };

    if (is_database_item && properties) {
        // Si es un ítem de base de datos, las propiedades van directamente en 'properties'
        createPagePayload.properties = properties; // Sobrescribe el título si las propiedades incluyen uno
    } else if (properties) {
        // Si no es un ítem de base de datos pero tiene propiedades, Notion no lo maneja directamente así
        console.warn("Propiedades proporcionadas para una página que no es un ítem de base de datos. Se ignorarán o se intentará mapear a contenido.");
    }

    // ⭐ Es importante que si es un item de base de datos, el 'title' se mapee correctamente
    // a la propiedad 'title' de esa base de datos. Aquí asumimos que el 'title' del input
    // se mapea a la propiedad de título de la base de datos (que puede tener un nombre diferente).
    // Para simplificar, si is_database_item es true y properties es un objeto,
    // se usará directamente el 'properties' del input. Asegúrate que tu LLM genera esto correctamente.
    if (is_database_item && properties && properties.title) {
        createPagePayload.properties.title = properties.title;
    }


    const response = await notion.pages.create(createPagePayload);

    console.log(`Página de Notion "${title}" creada exitosamente para el usuario ${userId}. ID: ${response.id}`);

    return NextResponse.json({
      status: "success",
      message: `¡Página "${title}" creada exitosamente en Notion!`,
      page_id: response.id,
      page_url: response.url,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear página en Notion para user ${userId}:`, e.message);
    let errorMessage = `Error inesperado: ${e.message}. No se pudo crear la página en Notion.`;
    if (e.code === 'object_not_found' || e.code === 'validation_error') {
        errorMessage = `Error al crear la página en Notion: ${e.message}. Asegúrate de que el ID del padre (página o base de datos) es correcto y tienes permisos.`
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}