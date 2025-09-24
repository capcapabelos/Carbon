import { useEffect, useState } from "react";

export function useGooglePicker() {
  const [pickerLoaded, setPickerLoaded] = useState(false);

  useEffect(() => {
    // Evitar cargar varias veces
    if ((window as any).google?.picker) {
      setPickerLoaded(true);
      return;
    }

    // Cargar script de Google API
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => {
      (window as any).gapi.load("picker", () => {
        setPickerLoaded(true);
      });
    };
    document.body.appendChild(script);

    return () => {
      document.body.removeChild(script);
    };
  }, []);

  return { pickerLoaded };
}
