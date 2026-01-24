// app/api/canvas-workflows/complete-configuration/route.ts
//
// 🔥 v2.0: Endpoint para finalizar la configuración de un workflow desde el canvas
// Valida los parámetros y cambia el status de 'needs_configuration' a 'pending'

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { normalizeStep, checkCompletion } from '@/lib/workflows/dataChaining';

// ============================================================================
// TYPES
// ============================================================================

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

interface ValidationResult {
  isValid: boolean;
  errors: Array<{
    stepIndex: number;
    nodeName: string;
    missingParams: string[];
    message: string;
  }>;
}

// ============================================================================
// VALIDATION HELPER
// ============================================================================

function validateSteps(steps: any[]): ValidationResult {
  const errors: ValidationResult['errors'] = [];
  
  steps.forEach((step, index) => {
    const params = step.params || {};
    const missingParams = step.missing_params || [];
    
    // Buscar parámetros requeridos que faltan
    const missingRequired = missingParams
      .filter((mp: any) => mp.required)
      .filter((mp: any) => {
        const value = params[mp.key];
        return !value || 
               value === '' || 
               value === '{{REQUIRES_INPUT}}' ||
               value === null ||
               value === undefined;
      })
      .map((mp: any) => mp.key);
    
    if (missingRequired.length > 0) {
      errors.push({
        stepIndex: index,
        nodeName: step.display_title || step.technical_action || `Step ${index + 1}`,
        missingParams: missingRequired,
        message: `Faltan ${missingRequired.length} parámetro(s) requerido(s)`,
      });
    }
  });
  
  return {
    isValid: errors.length === 0,
    errors,
  };
}

// ============================================================================
// ROUTE HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const body: RequestBody = await request.json();
    const { workflowId, userId, configuredSteps } = body;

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
    }, '📋 [COMPLETE-CONFIG] Starting workflow completion...');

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

    // 2. Verificar autorización
    if (workflow.user_id !== userId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 403 }
      );
    }

    // 3. Merge de los parámetros configurados
    let updatedSteps = workflow.steps || [];
    
    if (configuredSteps && configuredSteps.length > 0) {
      updatedSteps = updatedSteps.map((step: any, index: number) => {
        const configuredStep = configuredSteps.find(cs => cs.stepIndex === index);
        
        if (configuredStep && configuredStep.parameters) {
          const mergedParams = {
            ...(step.params || {}),
            ...configuredStep.parameters,
          };
          
          const normalizedStep = normalizeStep({
            ...step,
            params: mergedParams,
          });
          
          return {
            ...normalizedStep,
            configured_in_canvas: true,
            canvas_configured_at: new Date().toISOString(),
          };
        }
        
        return normalizeStep(step);
      });
    } else {
      updatedSteps = updatedSteps.map((step: any) => normalizeStep(step));
    }

    // 4. Validar los steps
    const validation = validateSteps(updatedSteps);
    
    workerLogger.info({ 
      workflowId,
      isValid: validation.isValid,
      errorsCount: validation.errors.length,
    }, '🔍 [COMPLETE-CONFIG] Validation result');

    // 5. Si hay errores de validación, retornar sin cambiar status
    if (!validation.isValid) {
      await supabaseAdmin
        .from('proposed_workflows')
        .update({
          steps: updatedSteps,
          metadata: {
            ...workflow.metadata,
            last_validation_errors: validation.errors,
            last_validation_at: new Date().toISOString(),
          },
        })
        .eq('id', workflowId);
      
      return NextResponse.json({
        success: false,
        error: 'Validation failed',
        validationErrors: validation.errors,
        data: {
          workflowId,
          status: workflow.status,
          isFullyConfigured: false,
        },
      }, { status: 422 });
    }

    // 6. Validación pasada - Cambiar status a 'pending'
    const newStatus = 'pending';

    const { data: updatedWorkflow, error: updateError } = await supabaseAdmin
      .from('proposed_workflows')
      .update({
        steps: updatedSteps,
        status: newStatus,
        metadata: {
          ...workflow.metadata,
          is_ready_for_execution: true,
          configured_in_canvas: true,
          canvas_configuration_completed_at: new Date().toISOString(),
          total_steps: updatedSteps.length,
          configured_steps: configuredSteps?.length || updatedSteps.length,
          normalization_applied: true,
          config_version: '3.0',
          last_validation_errors: null,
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

    // 7. Aprender preferencias (interno, no bloquea)
    learnUserPreferencesInternal(userId, updatedSteps).catch(err => {
      workerLogger.warn({ err }, '⚠️ [COMPLETE-CONFIG] Learning phase failed');
    });

    workerLogger.info({ 
      workflowId,
      newStatus,
      stepsCount: updatedSteps.length,
    }, '🚀 [COMPLETE-CONFIG] Workflow ready for execution');

    return NextResponse.json({
      success: true,
      data: {
        workflowId,
        status: newStatus,
        isFullyConfigured: true,
        completedAt: new Date().toISOString(),
        message: 'Workflow listo para ejecutar. Disponible en la lista de workflows.',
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

// ============================================================================
// HELPER: Learn user preferences (interno - sin llamada HTTP)
// ============================================================================

async function learnUserPreferencesInternal(userId: string, steps: any[]) {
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

  // Guardar directamente en la tabla de preferencias (sin HTTP)
  try {
    for (const pref of preferences) {
      await supabaseAdmin
        .from('user_workflow_preferences')
        .upsert({
          user_id: userId,
          technical_action: pref.technical_action,
          param_key: pref.param_key,
          last_value: pref.last_value,
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'user_id,technical_action,param_key',
        });
    }
  } catch (err) {
    // No crítico, solo log
    workerLogger.warn({ err }, 'Failed to save user preferences');
  }
}