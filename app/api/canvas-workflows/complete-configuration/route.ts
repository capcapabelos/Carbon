// app/api/canvas-workflows/complete-configuration/route.ts
// Endpoint para finalizar la configuración de un workflow desde el canvas
// y enviarlo al WorkflowListContainer listo para ejecución

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { normalizeStep, checkCompletion } from '@/lib/workflows/dataChaining';

interface ConfiguredStep {
  stepIndex: number;
  nodeName: string;
  parameters: Record<string, any>;
  displayName: string;
}

interface RequestBody {
  workflowId: string;
  userId: string;
  configuredSteps: ConfiguredStep[];
}

export async function POST(request: NextRequest) {
  try {
    const body: RequestBody = await request.json();
    const { workflowId, userId, configuredSteps } = body;

    // Validación básica
    if (!workflowId) {
      return NextResponse.json(
        { success: false, error: 'workflowId is required' },
        { status: 400 }
      );
    }

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'userId is required' },
        { status: 400 }
      );
    }

    workerLogger.info({ 
      workflowId, 
      userId,
      stepsCount: configuredSteps?.length || 0 
    }, '📋 [COMPLETE-CONFIG] Completing workflow configuration...');

    // 1. Obtener el workflow actual
    const { data: workflow, error: fetchError } = await supabaseAdmin
      .from('proposed_workflows')
      .select('*')
      .eq('id', workflowId)
      .single();

    if (fetchError || !workflow) {
      workerLogger.error({ fetchError }, '❌ [COMPLETE-CONFIG] Workflow not found');
      return NextResponse.json(
        { success: false, error: 'Workflow not found' },
        { status: 404 }
      );
    }

    // 2. Verificar que el workflow pertenece al usuario
    if (workflow.user_id !== userId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 403 }
      );
    }

    // 3. Merge de los parámetros configurados en los steps existentes
    let updatedSteps = workflow.steps || [];
    
    if (configuredSteps && configuredSteps.length > 0) {
      updatedSteps = updatedSteps.map((step: any, index: number) => {
        const configuredStep = configuredSteps.find(cs => cs.stepIndex === index);
        
        if (configuredStep && configuredStep.parameters) {
          // Merge de parámetros: existentes + nuevos del canvas
          const mergedParams = {
            ...(step.params || {}),
            ...configuredStep.parameters,
          };
          
          // Normalizar el step usando el módulo de dataChaining
          const normalizedStep = normalizeStep({
            ...step,
            params: mergedParams,
          });
          
          return {
            ...normalizedStep,
            // Marcar que fue configurado en el canvas
            configured_in_canvas: true,
            canvas_configured_at: new Date().toISOString(),
          };
        }
        
        // Normalizar steps sin cambios también
        return normalizeStep(step);
      });
    } else {
      // Si no hay configuredSteps, normalizar todos los steps existentes
      updatedSteps = updatedSteps.map((step: any) => normalizeStep(step));
    }

    // 4. Verificar si todos los parámetros requeridos están configurados
    const isFullyConfigured = checkCompletion(updatedSteps);
    
    // 5. Determinar el nuevo status
    // 'pending' = listo para ejecutar (compatible con WorkflowListContainer)
    // 'needs_configuration' = aún faltan parámetros
    const newStatus = isFullyConfigured ? 'pending' : 'needs_configuration';

    workerLogger.info({ 
      workflowId,
      isFullyConfigured,
      newStatus,
      stepsCount: updatedSteps.length 
    }, '✅ [COMPLETE-CONFIG] Configuration validated');

    // 6. Actualizar el workflow en Supabase
    // NOTA: No usamos 'updated_at' ya que puede no existir en el schema
    const { data: updatedWorkflow, error: updateError } = await supabaseAdmin
      .from('proposed_workflows')
      .update({
        steps: updatedSteps,
        status: newStatus,
        metadata: {
          ...workflow.metadata,
          is_ready_for_execution: true, // Siempre true cuando viene del canvas
          configured_in_canvas: true,
          canvas_configuration_completed_at: new Date().toISOString(),
          total_steps: updatedSteps.length,
          configured_steps: configuredSteps?.length || 0,
          normalization_applied: true,
          config_version: '2.0',
        },
      })
      .eq('id', workflowId)
      .select()
      .single();

    if (updateError) {
      workerLogger.error({ updateError }, '❌ [COMPLETE-CONFIG] Error updating workflow');
      return NextResponse.json(
        { success: false, error: 'Failed to update workflow', details: updateError.message },
        { status: 500 }
      );
    }

    // 7. Aprender preferencias del usuario (opcional, no bloquea)
    try {
      await learnUserPreferences(userId, updatedSteps);
    } catch (learnError) {
      workerLogger.warn({ learnError }, '⚠️ [COMPLETE-CONFIG] Learning phase skipped');
    }

    workerLogger.info({ 
      workflowId,
      newStatus,
      isFullyConfigured 
    }, '🚀 [COMPLETE-CONFIG] Workflow configuration completed');

    return NextResponse.json({
      success: true,
      data: {
        workflowId,
        status: newStatus,
        isFullyConfigured,
        message: isFullyConfigured 
          ? 'Workflow fully configured and ready to execute'
          : 'Workflow ready to execute (some optional parameters may be missing)',
      },
    });

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack 
    }, '❌ [COMPLETE-CONFIG] Critical error');
    
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * Aprende las preferencias del usuario basándose en los parámetros configurados
 */
async function learnUserPreferences(userId: string, steps: any[]) {
  const preferences = steps.flatMap(step => {
    const params = step.params || {};
    
    return Object.entries(params)
      .filter(([key, val]) => {
        const k = key.toLowerCase();
        const isHeavyField = k.includes('attachment') || k.includes('file') || k.includes('content');
        const isBase64 = typeof val === 'string' && val.startsWith('data:');
        const isChainedValue = typeof val === 'string' && val.includes('.output.');
        
        return (
          (k.includes('id') || k.includes('channel') || k.includes('workspace') || 
           k.includes('to') || k.includes('subject')) &&
          val !== '' &&
          typeof val === 'string' &&
          !isHeavyField &&
          !isBase64 &&
          !isChainedValue
        );
      })
      .map(([key, val]) => ({
        technical_action: step.technical_action,
        param_key: key,
        last_value: val
      }));
  });

  if (preferences.length === 0) return;

  // Llamar al endpoint de aprendizaje interno
  await fetch(`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/workflows/user/learn-context`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${process.env.INTERNAL_API_KEY || ''}`,
    },
    body: JSON.stringify({ 
      preferences,
      userId, // Incluir userId para el contexto
    }),
  });
}