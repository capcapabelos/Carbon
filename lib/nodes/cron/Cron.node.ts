// lib/nodes/cron/Cron.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const cronNode: INodeTypeDescription = {
  displayName: 'Cron',
  name: 'n8n-nodes-base.cron',
  icon: 'fa:clock',
  group: ['trigger', 'schedule'],
  version: 1,
  hidden: true,
  description: 'Triggers the workflow at a specific time',
  eventTriggerDescription: '',
  activationMessage: 'Your cron trigger will now trigger executions on the schedule you have defined.',
  defaults: {
    name: 'Cron',
    color: '#29a568',
  },
  inputs: [],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: "This workflow will run on the schedule you define here once you publish it.<br><br>For testing, you can also trigger it manually: by going back to the canvas and clicking 'execute workflow'",
      name: 'notice',
      type: 'notice',
      default: '',
    },
    {
      displayName: 'Trigger Times',
      name: 'triggerTimes',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
        multipleValueButtonText: 'Add Time',
      },
      default: {},
      description: 'Triggers for the workflow',
      placeholder: 'Add Cron Time',
      options: [
        {
          name: 'item',
          displayName: 'Item',
          values: [
            {
              displayName: 'Mode',
              name: 'mode',
              type: 'options',
              options: [
                {
                  name: 'Every Minute',
                  value: 'everyMinute',
                },
                {
                  name: 'Every Hour',
                  value: 'everyHour',
                },
                {
                  name: 'Every Day',
                  value: 'everyDay',
                },
                {
                  name: 'Every Week',
                  value: 'everyWeek',
                },
                {
                  name: 'Every Month',
                  value: 'everyMonth',
                },
                {
                  name: 'Every X',
                  value: 'everyX',
                },
                {
                  name: 'Custom',
                  value: 'custom',
                },
              ],
              default: 'everyDay',
              description: 'How often to trigger',
            },
            {
              displayName: 'Hour',
              name: 'hour',
              type: 'number',
              typeOptions: {
                minValue: 0,
                maxValue: 23,
              },
              displayOptions: {
                show: {
                  mode: ['everyDay', 'everyWeek', 'everyMonth'],
                },
              },
              default: 0,
              description: 'The hour of the day to trigger (24h format)',
            },
            {
              displayName: 'Minute',
              name: 'minute',
              type: 'number',
              typeOptions: {
                minValue: 0,
                maxValue: 59,
              },
              displayOptions: {
                show: {
                  mode: ['everyDay', 'everyWeek', 'everyMonth', 'everyHour'],
                },
              },
              default: 0,
              description: 'The minute of the hour to trigger',
            },
            {
              displayName: 'Day of Month',
              name: 'dayOfMonth',
              type: 'number',
              typeOptions: {
                minValue: 1,
                maxValue: 31,
              },
              displayOptions: {
                show: {
                  mode: ['everyMonth'],
                },
              },
              default: 1,
              description: 'The day of the month to trigger',
            },
            {
              displayName: 'Weekday',
              name: 'weekday',
              type: 'options',
              displayOptions: {
                show: {
                  mode: ['everyWeek'],
                },
              },
              options: [
                { name: 'Sunday', value: '0' },
                { name: 'Monday', value: '1' },
                { name: 'Tuesday', value: '2' },
                { name: 'Wednesday', value: '3' },
                { name: 'Thursday', value: '4' },
                { name: 'Friday', value: '5' },
                { name: 'Saturday', value: '6' },
              ],
              default: '1',
              description: 'The weekday to trigger',
            },
            {
              displayName: 'Cron Expression',
              name: 'cronExpression',
              type: 'string',
              displayOptions: {
                show: {
                  mode: ['custom'],
                },
              },
              default: '* * * * *',
              description: 'Custom cron expression. Use * * * * * format (minute, hour, day of month, month, day of week).',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'number',
              typeOptions: {
                minValue: 1,
              },
              displayOptions: {
                show: {
                  mode: ['everyX'],
                },
              },
              default: 1,
              description: 'The value for the interval',
            },
            {
              displayName: 'Unit',
              name: 'unit',
              type: 'options',
              displayOptions: {
                show: {
                  mode: ['everyX'],
                },
              },
              options: [
                { name: 'Minutes', value: 'minutes' },
                { name: 'Hours', value: 'hours' },
              ],
              default: 'hours',
              description: 'The unit of the interval',
            },
          ],
        },
      ],
    },
  ],
};
