// lib/ai/workflow-utils.ts
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

export function getStepStatus(step: any) {
  const tool = allAvailableTools.find(t => t.function.name === step.technical_action);
  if (!tool) return { status: 'ready', missing: [] };

  const required = tool.function.parameters.required || [];
  const missing = required.filter(param => 
    !step.params?.[param] || step.params[param] === "{{REQUIRES_INPUT}}"
  );

  return {
    status: missing.length > 0 ? 'incomplete' : 'ready',
    missingFields: missing.map(m => ({
      key: m,
      label: m.toUpperCase().replace(/_/g, ' '),
      description: tool.function.parameters.properties[m]?.description
    }))
  };
}