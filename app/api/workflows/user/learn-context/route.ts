import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { auth } from "@clerk/nextjs/server";

/**
 * 🔥 EXTRACCIÓN DEFENSIVA DE DATOS
 * Soporta ambos formatos: technical_action/params y tool/args
 */
function extractPreferenceData(pref: any) {
    return {
        technical_action: pref.technical_action || pref.tool || '',
        param_key: pref.param_key || '',
        last_value: pref.last_value || ''
    };
}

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

        console.log('[LEARN-CONTEXT] Received preferences:', preferences.length);

        // --- FILTRADO INTELIGENTE DE SEGURIDAD ---
        const rowsToUpsert = preferences
            .map(extractPreferenceData) // ✅ Normalizar formato
            .filter((pref: any) => {
                // 1. CRÍTICO: Nunca aprender de tareas manuales
                if (pref.technical_action === 'manual_task_fallback') {
                    console.log('[LEARN-CONTEXT] Skipping manual task');
                    return false;
                }

                // 2. Validar integridad básica del dato
                const hasValue = pref.last_value !== undefined && 
                                 pref.last_value !== null && 
                                 pref.last_value !== "";
                
                // 3. Evitar aprender placeholders
                const isClean = typeof pref.last_value === 'string' ? 
                               !pref.last_value.includes('{{') && 
                               pref.last_value !== 'your_workspace_id' &&
                               pref.last_value !== 'your_channel_id' : 
                               true;

                // 4. Validar que tenga technical_action y param_key
                const hasRequiredFields = pref.technical_action && pref.param_key;

                const isValid = hasValue && isClean && hasRequiredFields;
                
                if (!isValid) {
                    console.log('[LEARN-CONTEXT] Filtered out:', {
                        technical_action: pref.technical_action,
                        param_key: pref.param_key,
                        reason: !hasValue ? 'no_value' : !isClean ? 'placeholder' : 'missing_fields'
                    });
                }

                return isValid;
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
            console.log('[LEARN-CONTEXT] No valid preferences to save');
            return NextResponse.json({ 
                success: true, 
                message: "Skipped (All Filtered)" 
            });
        }

        console.log('[LEARN-CONTEXT] Upserting preferences:', rowsToUpsert.length);

        // Upsert en Supabase
        const { error } = await supabaseAdmin
            .from('user_smart_context')
            .upsert(rowsToUpsert, { 
                onConflict: 'user_id,technical_action,param_key',
                ignoreDuplicates: false 
            });

        if (error) {
            console.error('[LEARN-CONTEXT] Database error:', error);
            throw error;
        }

        console.log('[LEARN-CONTEXT] Successfully saved preferences');

        return NextResponse.json({ 
            success: true, 
            learned_count: rowsToUpsert.length 
        });

    } catch (error: any) {
        console.error("[LEARN-CONTEXT] Error:", error.message);
        return NextResponse.json({ 
            error: "Internal Error",
            details: error.message 
        }, { status: 500 });
    }
}