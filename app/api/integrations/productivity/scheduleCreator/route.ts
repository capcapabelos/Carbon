// app/api/integrations/productivity/scheduleCreator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { tasks, start_date, daily_work_hours } = await req.json();

  if (!tasks || tasks.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: tasks.' }, { status: 400 });
  }

  try {
    // Real business logic: Create an effective schedule.
    // This would involve optimizing task placement based on priority, duration,
    // and available work hours, potentially using a scheduling algorithm or LLM logic.
    console.log(`ScheduleCreator: Creating schedule for user ${userId} starting on ${start_date || 'today'}.`);

    // Simple mock schedule generation
    const scheduledItems = tasks.map((task: any, index: number) => ({
      task_name: task.name,
      estimated_time: `${task.duration_minutes} min`,
      priority: task.priority,
      scheduled_day: `Día ${index + 1} del plan`, // Simplified scheduling for mock
      notes: task.due_date ? `Fecha límite: ${task.due_date}.` : '',
    }));

    const scheduleOverview = {
      start_date: start_date || new Date().toISOString().split('T')[0],
      daily_hours: daily_work_hours || 8,
      scheduled_tasks: scheduledItems,
      recommendation: "Prioriza las tareas de alta importancia y sé flexible con tu tiempo.",
    };

    return NextResponse.json({
      status: "success",
      message: `Your schedule has been successfully created.`,
      action_details: {
        schedule_overview: scheduleOverview,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in scheduleCreator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error creating schedule: ${errorMessage}` }, { status: 200 });
  }
}