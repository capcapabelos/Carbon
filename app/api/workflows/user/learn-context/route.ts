import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { auth } from "@clerk/nextjs/server";

export async function POST(req: Request) {
    try {
        const { userId: authUserId } = await auth();

        if (!authUserId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { preferences } = await req.json();

        if (!preferences || !Array.isArray(preferences) || preferences.length === 0) {
            return NextResponse.json({ message: "No preferences provided" }, { status: 200 });
        }

        // --- FILTRADO INTELIGENTE DE SEGURIDAD ---
        const rowsToUpsert = preferences
            .filter((pref: any) => {
                // 1. CRÍTICO: Nunca aprender de tareas manuales. Son contextuales y únicas.
                if (pref.technical_action === 'manual_task_fallback') return false;

                // 2. Validar integridad básica del dato
                const hasValue = pref.last_value !== undefined && pref.last_value !== null && pref.last_value !== "";
                
                // 3. Evitar aprender placeholders si se colaron
                const isClean = typeof pref.last_value === 'string' ? !pref.last_value.includes('{{') : true;

                return hasValue && isClean;
            })
            .map((pref: any) => {
                // Truncado preventivo para evitar ataques de desbordamiento
                const safeValue = String(pref.last_value).substring(0, 1000);

                return {
                    user_id: authUserId,
                    technical_action: pref.technical_action,
                    param_key: pref.param_key,
                    last_value: safeValue,
                    updated_at: new Date().toISOString()
                };
            });

        if (rowsToUpsert.length === 0) {
            return NextResponse.json({ success: true, message: "Skipped (Filtered)" });
        }

        // Upsert en Supabase
        const { error } = await supabaseAdmin
            .from('user_smart_context')
            .upsert(rowsToUpsert, { 
                onConflict: 'user_id,technical_action,param_key',
                ignoreDuplicates: false 
            });

        if (error) throw error;

        return NextResponse.json({ 
            success: true, 
            learned_count: rowsToUpsert.length 
        });

    } catch (error: any) {
        console.error("Context learning error:", error.message);
        return NextResponse.json({ error: "Internal Error" }, { status: 500 });
    }
}