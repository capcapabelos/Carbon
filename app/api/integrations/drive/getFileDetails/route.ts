// app/api/integrations/drive/getFileDetails/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Imports the token validation function

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const fileId = searchParams.get('file_id');

  if (!fileId) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: file_id to get details.' }, { status: 400 });
  }

  try {
    // ⭐ KEY CHANGE: Get the validated OAuth2 client and tokens from the centralized function
    const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
    const drive = google.drive({ version: 'v3', auth: oauth2Client });

    const res = await drive.files.get({
      fileId: fileId,
      fields: 'id, name, mimeType, webViewLink, webContentLink, size, createdTime, modifiedTime, parents, owners, permissions',
    });

    const fileDetails = res.data;

    if (!fileDetails.id) {
        return NextResponse.json({ status: "error", message: `File or folder with ID ${fileId} not found.` }, { status: 404 });
    }

    console.log(`✅ Drive file details for ID ${fileId} successfully retrieved for user ${userId}`);
    return NextResponse.json({
      status: "success",
      message: `Details for "${fileDetails.name}" successfully retrieved.`,
      file_details: {
        id: fileDetails.id,
        name: fileDetails.name,
        mime_type: fileDetails.mimeType,
        is_folder: fileDetails.mimeType === 'application/vnd.google-apps.folder',
        web_view_link: fileDetails.webViewLink,
        web_content_link: fileDetails.webContentLink,
        size: fileDetails.size,
        created_time: fileDetails.createdTime,
        modified_time: fileDetails.modifiedTime,
        parent_folder_ids: fileDetails.parents,
        owners: fileDetails.owners?.map(o => o.emailAddress),
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error getting Google Drive file details for ID ${fileId}:`, error.message || error);
    const errorMessage = error.message || 'Unknown error during Google Drive file details retrieval.';
    return NextResponse.json({ status: "error", message: `Error retrieving Google Drive file/folder details: ${errorMessage}` }, { status: 200 });
  }
}