// lib/audioUtils.ts

export const playAppleTick = () => {
  // Verificamos si estamos en el navegador
  if (typeof window === 'undefined') return;

  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  const oscillator = audioCtx.createOscillator();
  const gainNode = audioCtx.createGain();

  oscillator.type = 'sine'; // Sonido suave
  oscillator.frequency.setValueAtTime(800, audioCtx.currentTime); // Frecuencia alta para el "click"
  
  // Envolvente de volumen: empieza rápido y cae en milisegundos
  gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
  gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.05);

  oscillator.connect(gainNode);
  gainNode.connect(audioCtx.destination);

  oscillator.start();
  oscillator.stop(audioCtx.currentTime + 0.05); // Dura solo 50ms
};