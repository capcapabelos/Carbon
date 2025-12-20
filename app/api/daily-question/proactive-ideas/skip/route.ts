import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, idea } = await req.json();

        if (!userId || !idea) {
            return NextResponse.json({ error: 'Missing userId or idea' }, { status: 400 });
        }

        console.log(`🧹 Saltando idea proactiva para usuario ${userId}`);

        const { error } = await supabaseAdmin
            .from('brain_items')
            .delete()
            .eq('user_id', userId)
            .eq('content', idea)
            .eq('source', 'proactive_idea_pending'); // Borramos solo de la fuente de ideas

        if (error) throw error;

        return NextResponse.json({ success: true, message: 'Idea removed from queue' });
    } catch (err: any) {
        console.error('❌ Error en skip de ideas:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}