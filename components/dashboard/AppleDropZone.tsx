"use client";

import React, { useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { Paperclip, X, FileText, Image as ImageIcon, Plus } from 'lucide-react';
import styles from '@/styles/StepConfigModal.module.css';
import { toast } from 'sonner';

interface AppleDropZoneProps {
  value: any[]; // Array de objetos { filename, type, content }
  onChange: (files: any[]) => void;
}

export default function AppleDropZone({ value = [], onChange }: AppleDropZoneProps) {
  const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB límite estricto

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    // 1. Creamos una promesa por cada archivo para leerlos todos en paralelo
    const filePromises = acceptedFiles.map((file) => {
      return new Promise<any>((resolve) => {
        // Validación de tamaño
        if (file.size > MAX_FILE_SIZE) {
          toast.error(`El archivo ${file.name} supera el límite de 4MB.`);
          resolve(null); // Retornamos null para filtrarlo después
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          const base64Data = reader.result as string;
          
          resolve({
            filename: file.name,
            type: file.type,
            size: file.size,
            content: base64Data
          });
        };
        reader.readAsDataURL(file);
      });
    });

    // 2. Esperamos a que todos los archivos se lean
    const newFiles = await Promise.all(filePromises);

    // 3. Filtramos los nulos (errores de tamaño) y los duplicados
    const validFiles = newFiles.filter((newFile) => {
      if (!newFile) return false; // Fue un archivo muy grande
      
      // Chequeo de duplicados contra el estado actual (value)
      const exists = value.some((existing) => existing.filename === newFile.filename);
      if (exists) return false;

      // Chequeo de duplicados dentro de la misma subida (si el usuario arrastra el mismo archivo 2 veces)
      const duplicateInBatch = newFiles.filter(f => f && f.filename === newFile.filename).length > 1;
      // Nota: Esto es opcional, pero buena práctica. Por simplicidad dejamos pasar si no está en 'value'.
      
      return true;
    });

    // 4. Si hay archivos nuevos válidos, actualizamos UNA SOLA VEZ
    if (validFiles.length > 0) {
      // AQUÍ ESTABA EL ERROR: Pasamos el array completo nuevo, no una función
      onChange([...value, ...validFiles]);
    }

  }, [value, onChange, MAX_FILE_SIZE]); // 'value' debe estar en dependencias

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
      {/* Visualización de archivos ya adjuntos */}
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

      {/* Zona de Drop */}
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
          </div>
        </div>
      </div>
    </div>
  );
}