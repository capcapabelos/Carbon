"use client";

import React, { useRef, useState, useEffect } from 'react';
import styles from '@/styles/AppleTimePicker.module.css';

interface AppleTimePickerProps {
  onChange: (time: string) => void;
  isInvalid?: boolean;
  defaultValue?: string; 
}

const HOURS = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, '0'));

let sharedAudioCtx: AudioContext | null = null;

const playAppleTick = () => {
  if (typeof window === 'undefined') return;
  try {
    if (!sharedAudioCtx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();

    const bufferSize = sharedAudioCtx.sampleRate * 0.02;
    const buffer = sharedAudioCtx.createBuffer(1, bufferSize, sharedAudioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) { data[i] = Math.random() * 2 - 1; }

    const source = sharedAudioCtx.createBufferSource();
    source.buffer = buffer;
    const filter = sharedAudioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1200;
    filter.Q.value = 1;
    const gainNode = sharedAudioCtx.createGain();
    gainNode.gain.setValueAtTime(0.06, sharedAudioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, sharedAudioCtx.currentTime + 0.01);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(sharedAudioCtx.destination);
    source.start();
  } catch (e) { console.warn("AudioContext error:", e); }
};

export default function AppleTimePicker({ onChange, isInvalid, defaultValue }: AppleTimePickerProps) {
  const initialH = defaultValue?.split(':')[0] || "12";
  const initialM = defaultValue?.split(':')[1] || "00";

  const [selectedHour, setSelectedHour] = useState(initialH);
  const [selectedMinute, setSelectedMinute] = useState(initialM);
  const lastEmittedTime = useRef("");

  useEffect(() => {
    if (defaultValue) {
      const [h, m] = defaultValue.split(':');
      if (h && m) {
        setSelectedHour(h);
        setSelectedMinute(m);
      }
    }
  }, [defaultValue]);

  useEffect(() => {
    const currentTime = `${selectedHour}:${selectedMinute}`;
    if (lastEmittedTime.current !== currentTime) {
      lastEmittedTime.current = currentTime;
      onChange(currentTime);
    }
  }, [selectedHour, selectedMinute, onChange]);

  return (
    <div className={styles.pickerContainer} data-invalid={isInvalid}>
      <div className={styles.pickerWrapper}>
        <Wheel items={HOURS} onSelect={setSelectedHour} targetValue={selectedHour} />
        <span className={styles.separator}>:</span>
        <Wheel items={MINUTES} onSelect={setSelectedMinute} targetValue={selectedMinute} />
        <div className={styles.selectionOverlay} />
      </div>
    </div>
  );
}

function Wheel({ items, onSelect, targetValue }: { items: string[], onSelect: (val: string) => void, targetValue: string }) {
  const ITEM_HEIGHT = 40;
  const containerRef = useRef<HTMLDivElement>(null);
  const lastIndex = useRef(-1);
  const isInitialScroll = useRef(true);
  
  // 1. EFECTO DE AUTO-SCROLL INICIAL
  useEffect(() => {
    if (containerRef.current && isInitialScroll.current) {
      const index = items.indexOf(targetValue);
      if (index !== -1) {
        containerRef.current.scrollTop = index * ITEM_HEIGHT;
        lastIndex.current = index;
        isInitialScroll.current = false;
      }
    }
  }, [targetValue, items]);

  // 2. EFECTO PARA CONTROLAR LA RUEDA DEL RATÓN (CORRECCIÓN APLICADA)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault(); // Detenemos el scroll nativo acelerado
      
      // Determinamos dirección (arriba o abajo)
      const direction = e.deltaY > 0 ? 1 : -1;
      
      // Calculamos el scroll actual y sumamos EXACTAMENTE un ITEM_HEIGHT
      const currentScroll = container.scrollTop;
      const targetScroll = currentScroll + (direction * ITEM_HEIGHT);
      
      // Aplicamos el scroll manualmente
      container.scrollTo({
        top: targetScroll,
        behavior: 'smooth' // Suavidad para que se sienta como iOS
      });
    };

    // { passive: false } es crucial para poder usar preventDefault()
    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [ITEM_HEIGHT]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const scrollTop = containerRef.current.scrollTop;
    const index = Math.round(scrollTop / ITEM_HEIGHT);
    
    if (index !== lastIndex.current && items[index]) {
      lastIndex.current = index;
      playAppleTick();

      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(5);
      }

      onSelect(items[index]);
    }
  };

  return (
    <div
      className={styles.wheelContainer}
      ref={containerRef}
      onScroll={handleScroll}
      style={{ height: ITEM_HEIGHT * 3 }}
    >
      <div className={styles.wheelSpace} style={{ height: ITEM_HEIGHT }} />
      {items.map((item, i) => (
        <div key={i} className={styles.wheelItem} style={{ height: ITEM_HEIGHT }}>
          {item}
        </div>
      ))}
      <div className={styles.wheelSpace} style={{ height: ITEM_HEIGHT }} />
    </div>
  );
}