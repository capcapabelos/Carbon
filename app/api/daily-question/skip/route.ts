import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, question } = await req.json();

        if (!userId || !question) {
            return NextResponse.json({ error: 'Missing userId or question' }, { status: 400 });
        }

        console.log(`🧹 Saltando pregunta para usuario ${userId}`);

        const { error } = await supabaseAdmin
            .from('brain_items')
            .delete()
            .eq('user_id', userId)
            .eq('content', question)
            .eq('source', 'daily_questions_pending'); // Nos aseguramos de borrar solo la pendiente

        if (error) throw error;

        return NextResponse.json({ success: true, message: 'Question removed from queue' });
    } catch (err: any) {
        console.error('❌ Error en skip de preguntas:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}