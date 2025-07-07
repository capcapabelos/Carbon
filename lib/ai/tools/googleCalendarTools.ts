// lib/ai/tools/googleCalendarTools.ts
import type { ChatCompletionTool } from 'openai/resources/chat/completions';

export const GOOGLE_CALENDAR_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "createCalendarEvent",
      description: "Crea un nuevo evento en el calendario de Google Calendar del usuario. Útil para organizar reuniones, recordatorios o citas. Requiere el título del evento (summary), la fecha y hora de inicio (startDateTime) y la fecha y hora de fin (endDateTime) en formato ISO 8601 (Ej: 'YYYY-MM-DDTHH:MM:SS'). También puede incluir una descripción (description), una lista de asistentes (attendees) por email, y el ID del calendario (calendarId, 'primary' por defecto).",
      parameters: {
        "type": "object",
        "properties": {
          "summary": {
            "type": "string",
            "description": "El título o resumen del evento.",
            "example": "Reunión de equipo semanal"
          },
          "description": {
            "type": "string",
            "description": "Una descripción detallada del evento.",
            "optional": true,
            "example": "Discutir los progresos del proyecto X y planificar la próxima fase."
          },
          "startDateTime": {
            "type": "string",
            "format": "date-time",
            "description": "La fecha y hora de inicio del evento en formato ISO 8601 (Ej: '2025-07-15T10:00:00').",
            "example": "2025-07-15T10:00:00"
          },
          "endDateTime": {
            "type": "string",
            "format": "date-time",
            "description": "La fecha y hora de fin del evento en formato ISO 8601 (Ej: '2025-07-15T11:00:00').",
            "example": "2025-07-15T11:00:00"
          },
          "attendees": {
            "type": "array",
            "items": {
              "type": "string",
              "format": "email"
            },
            "description": "Una lista de direcciones de correo electrónico de los asistentes al evento. Separa los emails con comas.",
            "optional": true,
            "example": ["ejemplo@dominio.com", "otro@dominio.com"]
          },
          "calendarId": {
            "type": "string",
            "description": "El ID del calendario donde se creará el evento. Si no se especifica, se usará el calendario principal del usuario ('primary').",
            "optional": true,
            "example": "primary"
          }
        },
        "required": ["summary", "startDateTime", "endDateTime"]
      }
    }
  }
];