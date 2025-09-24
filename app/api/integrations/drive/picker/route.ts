import { NextRequest, NextResponse } from "next/server";
import { ensureDriveTokensAreValid } from "@/lib/google-auth";

export async function GET(req: NextRequest) {
  try {
    const userId = req.headers.get("X-User-Id");
    if (!userId) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    console.log("Obteniendo token de Drive para userId:", userId);

    const { access_token } = await ensureDriveTokensAreValid(userId);

    return NextResponse.json({ access_token });
  } catch (error: any) {
    console.error("Error obteniendo token de Drive:", error);
    return NextResponse.json(
      { error: error.message || "Error desconocido" },
      { status: 500 }
    );
  }
}
