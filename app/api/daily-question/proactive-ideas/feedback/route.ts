import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, idea, rating } = await req.json();

        if (!userId || !idea || rating === undefined) {
            return NextResponse.json({ error: 'Faltan datos' }, { status: 400 });
        }

        // 1. Guardamos el feedback para analítica
        const { error: feedbackError } = await supabaseAdmin
            .from('brain_feedback')
            .insert([{
                user_id: userId,
                content: idea,
                rating: rating,
                created_at: new Date().toISOString()
            }]);

        if (feedbackError) throw feedbackError;

        // 2. ACTUALIZAMOS LA IDEA PARA ACTIVAR EL COOLDOWN
        // Cambiamos 'pending' a 'done'. Esto hace que el GET detecte actividad reciente.
        const { error: updateError } = await supabaseAdmin
            .from('brain_items')
            .update({ type: 'proactive_idea_done' })
            .eq('user_id', userId)
            .eq('content', idea)
            .eq('type', 'proactive_idea_pending');

        if (updateError) throw updateError;

        return NextResponse.json({ success: true, message: 'Idea completada y cooldown activado' });

    } catch (err: any) {
        console.error('❌ Error en feedback:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}