// lib/nodes/scheduleTrigger/ScheduleTrigger.node.ts
// Schedule Trigger - Triggers the workflow on a given schedule

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

/**
 * Schedule Trigger Node - Triggers the workflow on a given schedule
 */
export const scheduleTriggerNode: INodeTypeDescription = {
  displayName: 'Schedule Trigger',
  name: 'n8n-nodes-base.scheduleTrigger',
  icon: 'fa:clock',
  iconColor: '#31C49F',
  group: ['trigger', 'schedule'],
  version: [1, 1.1, 1.2, 1.3],
  defaultVersion: 1.3,
  subtitle: '',
  description: 'Triggers the workflow on a given schedule',
  eventTriggerDescription: '',
  activationMessage: 'Your schedule trigger will now trigger executions on the schedule you have defined.',
  defaults: {
    name: 'Schedule Trigger',
    color: '#31C49F',
  },

  // No credentials required
  credentials: [],

  inputs: [],
  outputs: ['main'],

  codex: {
    categories: ['Core Nodes'],
    alias: ['Time', 'Scheduler', 'Polling', 'Cron', 'Interval'],
  },

  // Panel de configuración del trigger
  triggerPanel: {
    header: 'Schedule Trigger',
    executionsHelp: {
      inactive: "This workflow will run on the schedule you define here once you publish it. For testing, you can also trigger it manually by going back to the canvas and clicking 'execute workflow'.",
      active: "This workflow is now active and will execute automatically on the schedule you defined.",
    },
    activationHint: "Once you've finished building your workflow, publish it to have it run automatically on schedule.",
  },

  properties: [
    // ---------- Notice ----------
    {
      displayName: "This workflow will run on the schedule you define here once you publish it. For testing, you can also trigger it manually: by going back to the canvas and clicking 'execute workflow'",
      name: 'notice',
      type: 'notice',
      default: '',
    },

    // ---------- Trigger Rules ----------
    {
      displayName: 'Trigger Rules',
      name: 'rule',
      placeholder: 'Add Rule',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      default: {
        interval: [
          {
            field: 'days',
          },
        ],
      },
      options: [
        {
          name: 'interval',
          displayName: 'Trigger Interval',
          values: [
            {
              displayName: 'Trigger Interval',
              name: 'field',
              type: 'options',
              default: 'days',
              options: [
                {
                  name: 'Seconds',
                  value: 'seconds',
                },
                {
                  name: 'Minutes',
                  value: 'minutes',
                },
                {
                  name: 'Hours',
                  value: 'hours',
                },
                {
                  name: 'Days',
                  value: 'days',
                },
                {
                  name: 'Weeks',
                  value: 'weeks',
                },
                {
                  name: 'Months',
                  value: 'months',
                },
                {
                  name: 'Custom (Cron)',
                  value: 'cronExpression',
                },
              ],
            },
            // Seconds
            {
              displayName: 'Seconds Between Triggers',
              name: 'secondsInterval',
              type: 'number',
              default: 30,
              displayOptions: {
                show: {
                  field: ['seconds'],
                },
              },
              description: 'Number of seconds between each workflow trigger',
              hint: 'Must be in range 1-59',
            },
            // Minutes
            {
              displayName: 'Minutes Between Triggers',
              name: 'minutesInterval',
              type: 'number',
              default: 5,
              displayOptions: {
                show: {
                  field: ['minutes'],
                },
              },
              description: 'Number of minutes between each workflow trigger',
              hint: 'Must be in range 1-59',
            },
            // Hours
            {
              displayName: 'Hours Between Triggers',
              name: 'hoursInterval',
              type: 'number',
              displayOptions: {
                show: {
                  field: ['hours'],
                },
              },
              default: 1,
              description: 'Number of hours between each workflow trigger',
              hint: 'Must be in range 1-23',
            },
            // Days
            {
              displayName: 'Days Between Triggers',
              name: 'daysInterval',
              type: 'number',
              displayOptions: {
                show: {
                  field: ['days'],
                },
              },
              default: 1,
              description: 'Number of days between each workflow trigger',
              hint: 'Must be in range 1-31',
            },
            // Weeks
            {
              displayName: 'Weeks Between Triggers',
              name: 'weeksInterval',
              type: 'number',
              displayOptions: {
                show: {
                  field: ['weeks'],
                },
              },
              default: 1,
              description: 'Would run every week unless specified otherwise',
            },
            // Months
            {
              displayName: 'Months Between Triggers',
              name: 'monthsInterval',
              type: 'number',
              displayOptions: {
                show: {
                  field: ['months'],
                },
              },
              default: 1,
              description: 'Would run every month unless specified otherwise',
            },
            // Day of Month (for months)
            {
              displayName: 'Trigger at Day of Month',
              name: 'triggerAtDayOfMonth',
              type: 'number',
              displayOptions: {
                show: {
                  field: ['months'],
                },
              },
              typeOptions: {
                minValue: 1,
                maxValue: 31,
              },
              default: 1,
              description: 'The day of the month to trigger (1-31)',
              hint: "If a month doesn't have this day, the node won't trigger",
            },
            // Weekdays (for weeks)
            {
              displayName: 'Trigger on Weekdays',
              name: 'triggerAtDay',
              type: 'multiOptions',
              displayOptions: {
                show: {
                  field: ['weeks'],
                },
              },
              typeOptions: {
                maxValue: 7,
              },
              options: [
                {
                  name: 'Monday',
                  value: 1,
                },
                {
                  name: 'Tuesday',
                  value: 2,
                },
                {
                  name: 'Wednesday',
                  value: 3,
                },
                {
                  name: 'Thursday',
                  value: 4,
                },
                {
                  name: 'Friday',
                  value: 5,
                },
                {
                  name: 'Saturday',
                  value: 6,
                },
                {
                  name: 'Sunday',
                  value: 0,
                },
              ],
              default: [0],
            },
            // Hour (for days, weeks, months)
            {
              displayName: 'Trigger at Hour',
              name: 'triggerAtHour',
              type: 'options',
              default: 0,
              displayOptions: {
                show: {
                  field: ['days', 'weeks', 'months'],
                },
              },
              options: [
                { name: 'Midnight', value: 0 },
                { name: '1am', value: 1 },
                { name: '2am', value: 2 },
                { name: '3am', value: 3 },
                { name: '4am', value: 4 },
                { name: '5am', value: 5 },
                { name: '6am', value: 6 },
                { name: '7am', value: 7 },
                { name: '8am', value: 8 },
                { name: '9am', value: 9 },
                { name: '10am', value: 10 },
                { name: '11am', value: 11 },
                { name: 'Noon', value: 12 },
                { name: '1pm', value: 13 },
                { name: '2pm', value: 14 },
                { name: '3pm', value: 15 },
                { name: '4pm', value: 16 },
                { name: '5pm', value: 17 },
                { name: '6pm', value: 18 },
                { name: '7pm', value: 19 },
                { name: '8pm', value: 20 },
                { name: '9pm', value: 21 },
                { name: '10pm', value: 22 },
                { name: '11pm', value: 23 },
              ],
              description: 'The hour of the day to trigger',
            },
            // Minute (for hours, days, weeks, months)
            {
              displayName: 'Trigger at Minute',
              name: 'triggerAtMinute',
              type: 'number',
              default: 0,
              displayOptions: {
                show: {
                  field: ['hours', 'days', 'weeks', 'months'],
                },
              },
              typeOptions: {
                minValue: 0,
                maxValue: 59,
              },
              description: 'The minute past the hour to trigger (0-59)',
            },
            // Cron Notice
            {
              displayName: 'You can find help generating your cron expression <a href="https://crontab.guru/examples.html" target="_blank">here</a>',
              name: 'notice',
              type: 'notice',
              displayOptions: {
                show: {
                  field: ['cronExpression'],
                },
              },
              default: '',
            },
            // Cron Expression
            {
              displayName: 'Expression',
              name: 'expression',
              type: 'string',
              default: '',
              placeholder: 'eg. 0 15 * 1 sun',
              displayOptions: {
                show: {
                  field: ['cronExpression'],
                },
              },
              hint: 'Format: [Second] [Minute] [Hour] [Day of Month] [Month] [Day of Week]',
            },
          ],
        },
      ],
    },
  ],

  // Limitar a 1 por workflow
  maxNodes: 1,
};

export default scheduleTriggerNode;
