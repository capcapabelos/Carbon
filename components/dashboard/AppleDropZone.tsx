"use client";

import React, { useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { Paperclip, X, FileText, Image as ImageIcon, Plus, AlertCircle } from 'lucide-react';
import styles from '@/styles/StepConfigModal.module.css';
import { toast } from 'sonner'; // O tu librería de notificaciones preferida

interface AppleDropZoneProps {
  value: any[]; // Array de objetos { filename, type, content }
  onChange: (files: any[]) => void;
}

export default function AppleDropZone({ value = [], onChange }: AppleDropZoneProps) {
  const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB límite estricto

  const onDrop = useCallback((acceptedFiles: File[]) => {
    acceptedFiles.forEach(file => {
      // Validación de tamaño
      if (file.size > MAX_FILE_SIZE) {
        toast.error(`El archivo ${file.name} supera el límite de 4MB.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const base64Data = reader.result as string;
        
        // Estructura EXACTA que espera el API de Gmail
        const newFile = {
          filename: file.name,
          type: file.type,
          size: file.size,
          content: base64Data // Contenido en Base64 con prefijo
        };

        // Evitar duplicados por nombre
        onChange((prev: any[]) => {
          const exists = prev.some(f => f.filename === newFile.filename);
          if (exists) return prev;
          return [...prev, newFile];
        });
      };
      reader.readAsDataURL(file);
    });
  }, [onChange]);

  const removeFile = (index: number) => {
    const newFiles = value.filter((_, i) => i !== index);
    onChange(newFiles);
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ 
    onDrop,
    multiple: true,
    maxSize: MAX_FILE_SIZE
  });

  return (
    <div className="flex flex-col gap-3">
      {/* Visualización de archivos ya adjuntos (Sensible al Dark/Light Mode) */}
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-1">
          {value.map((file, idx) => (
            <div key={idx} className={styles.fileChip}>
              {file.type.includes('image') ? <ImageIcon size={12} /> : <FileText size={12} />}
              <span className="truncate max-w-[150px] leading-none">
                {file.filename}
              </span>
              <button 
                type="button"
                onClick={(e) => { e.stopPropagation(); removeFile(idx); }}
                className={styles.fileRemoveBtn}
                title="Eliminar archivo"
              >
                <X size={10} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Zona de Drop estilo Apple Vanguardista */}
      <div 
        {...getRootProps()} 
        className={`${styles.appleDropZone} ${isDragActive ? styles.appleDropZoneActive : ''}`}
      >
        <input {...getInputProps()} />
        <div className={styles.appleDropZoneContent}>
          <div className={styles.appleDropZoneIcon}>
            {isDragActive ? (
              <Plus size={20} className="text-blue-400" />
            ) : (
              <Paperclip size={18} />
            )}
          </div>
          <div className="flex flex-col">
            <span className="text-[13px] font-semibold text-white">
              {isDragActive ? "Suelta los archivos aquí" : "Adjuntar archivos"}
            </span>
            <span className="text-[11px] text-gray-500 flex items-center gap-1">
              
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}