// types/react-mobile-datepicker.d.ts

declare module 'react-mobile-datepicker' {
  import * as React from 'react';

  type DatePickerTheme = 'default' | 'ios' | 'android' | 'dark' | 'android-dark';
  type DatePickerPreset = 'date' | 'datetime' | 'time';

  interface DatePickerProps {
    // El valor actual seleccionado, debe ser un objeto Date
    value?: Date;
    // Si el DatePicker está visible
    isOpen: boolean;
    // Función que se llama cuando se selecciona una fecha
    onSelect: (date: Date) => void;
    // Función que se llama cuando se cancela la selección
    onCancel: () => void;
    // Tipo de selección: 'date', 'datetime', 'time'
    preset?: DatePickerPreset;
    // Tema visual del DatePicker
    theme?: DatePickerTheme;
    // Fecha mínima seleccionable
    min?: Date;
    // Fecha máxima seleccionable
    max?: Date;
    // Locale para el formato de fecha/hora (ej. 'es', 'en')
    // Basado en la librería, es una cadena de texto para los locales incorporados.
    locale?: string;
    // Texto para el botón de confirmar
    confirmText?: string;
    // Texto para el botón de cancelar
    cancelText?: string;
    // Si deseas que las columnas se muevan en bucle (por ejemplo, para los meses)
    wheelMode?: 'natural' | 'cyclic';
    // Props adicionales que la librería pueda aceptar pero no estemos usando explícitamente
    [key: string]: any;
  }

  // Declara el componente como una clase que extiende React.Component
  export default class DatePicker extends React.Component<DatePickerProps> {}

  // Si la librería expone locales de alguna otra forma (aunque dijiste que no los tenías):
  // export const locales: { [key: string]: any };
  // export const en: any;
  // export const es: any;
}