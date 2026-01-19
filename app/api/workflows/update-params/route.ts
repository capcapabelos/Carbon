import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { 
  normalizeStep, 
  checkCompletion,
  isValidToken 
} from '@/lib/workflows/dataChaining';

export async function POST(req: Request) {
  try {
    const { workflowId, steps, userId } = await req.json();

    if (!workflowId || !steps || !userId) {
      return NextResponse.json({ error: "Datos insuficientes" }, { status: 400 });
    }

    workerLogger.info({ 
      workflowId, 
      userId,
      receivedStepsCount: steps.length 
    }, "🔄 [UPDATE-PARAMS] Sincronizando workflow...");

    // 🔥 NORMALIZAR TODOS LOS STEPS usando el módulo
    const normalizedSteps = steps.map((step: any, idx: number) => {
      const normalized = normalizeStep(step);
      
      workerLogger.info({ 
        stepIndex: idx,
        technical_action: normalized.technical_action,
        paramsKeys: Object.keys(normalized.params),
        hasAllFields: !!normalized.technical_action && !!normalized.params
      }, "🔍 [UPDATE-PARAMS] Step normalizado");
      
      return normalized;
    });

    // 1. Validar completitud usando el módulo
    const isFullyConfigured = checkCompletion(normalizedSteps);
    
    workerLogger.info({ 
      workflowId,
      isFullyConfigured,
      stepsCount: normalizedSteps.length 
    }, `✅ [UPDATE-PARAMS] Validación completada`);
    
    // Si está todo listo, pasa a 'pending'. Si no, 'needs_configuration'.
    const newGlobalStatus = isFullyConfigured ? 'pending' : 'needs_configuration';

    // 2. Análisis de conexiones (logging mejorado)
    const connectionAnalysis = normalizedSteps.map((step: any, idx: number) => {
      const connections = Object.entries(step.params || {})
        .filter(([_, value]) => 
          typeof value === 'string' && 
          value.includes('.output.') && 
          isValidToken(value)
        )
        .map(([key, value]) => ({ key, token: value }));

      return {
        stepIndex: idx,
        technical_action: step.technical_action,
        hasConnections: connections.length > 0,
        connections
      };
    }).filter((s: any) => s.hasConnections);

    if (connectionAnalysis.length > 0) {
      workerLogger.info({ 
        workflowId,
        connectedSteps: connectionAnalysis 
      }, "🔗 [UPDATE-PARAMS] Data chaining detectado");
    }

    // 3. Persistencia con steps normalizados
    const { error: updateError } = await supabaseAdmin
      .from('proposed_workflows')
      .update({ 
        steps: normalizedSteps, // ✅ Siempre normalizados
        status: newGlobalStatus,
        metadata: {
          last_configured_at: new Date().toISOString(),
          is_ready_for_execution: isFullyConfigured,
          step_count: normalizedSteps.length,
          normalization_applied: true,
          update_version: '5.0', // Versión actualizada
          has_data_chaining: connectionAnalysis.length > 0,
          connected_steps_count: connectionAnalysis.length
        }
      })
      .eq('id', workflowId)
      .eq('user_id', userId);

    if (updateError) {
      workerLogger.error({ updateError }, "❌ [UPDATE-PARAMS] Error en actualización");
      throw updateError;
    }

    workerLogger.info({ 
      workflowId,
      newStatus: newGlobalStatus,
      hasDataChaining: connectionAnalysis.length > 0
    }, "💾 [UPDATE-PARAMS] Workflow actualizado exitosamente");

    return NextResponse.json({ 
      success: true, 
      status: newGlobalStatus,
      isReady: isFullyConfigured,
      hasDataChaining: connectionAnalysis.length > 0
    });

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack 
    }, "❌ [UPDATE-PARAMS] Error crítico");
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}