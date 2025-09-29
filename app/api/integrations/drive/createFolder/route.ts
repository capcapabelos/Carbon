// app/api/integrations/drive/createFolder/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Imports the token validation function

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { folder_name, parent_folder_id } = await req.json();

  if (!folder_name) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: folder_name.' }, { status: 400 });
  }

  try {
    // ⭐ KEY CHANGE: Get the validated OAuth2 client and tokens from the centralized function
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const fileMetadata: any = {
      name: folder_name,
      mimeType: 'application/vnd.google-apps.folder', // MIME type for folders
    };

    if (parent_folder_id) {
      fileMetadata.parents = [parent_folder_id];
    }

    const res = await drive.files.create({
      requestBody: fileMetadata,
      fields: 'id, name, webViewLink, parents', // Request specific fields
    });

    console.log(`✅ Folder created in Google Drive successfully for user ${userId}:`, res.data.id);
    return NextResponse.json({
      status: "success",
      message: `Folder "${res.data.name}" created successfully in Google Drive.`,
      action_details: {
        folder_id: res.data.id,
        folder_name: res.data.name,
        web_view_link: res.data.webViewLink,
        parent_folder_id: res.data.parents ? res.data.parents[0] : null,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error creating Google Drive folder:', error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive folder creation.';
    return NextResponse.json({ status: "error", message: `Error creating Google Drive folder: ${errorMessage}` }, { status: 200 });
  }
}