import { createClientComponentClient } from '@supabase/auth-helpers-nextjs';

// Este cliente es seguro para el navegador
export const createBrowserClient = () => {
  return createClientComponentClient();
};