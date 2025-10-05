// app/api/integrations/drive/uploadFile/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; // Imports the token validation function
import { Readable } from 'stream'; // ⭐⭐⭐ ADDED: Import Readable from 'stream' ⭐⭐⭐

export async function POST(req: NextRequest) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
    }

    // --- KEY CHANGE HERE! We capture the full body before destructuring ---
    const requestBody = await req.json();
    
    // ⭐⭐ MEJORA CLAVE: NO IMPRIMIR LA CADENA COMPLETA BASE64 ⭐⭐
    const base64Length = requestBody.content_base64 ? requestBody.content_base64.length : 0;
    console.log(`DEBUG: Request body received in uploadFile: Filename: ${requestBody.filename}, MIME Type: ${requestBody.mime_type}, Base64 Length: ${base64Length} characters.`); 
    // ^^^ El log ahora es seguro y no satura el contexto ^^^

    const { filename, mime_type, content_base64, parent_folder_id } = requestBody; // <-- Destructure from the captured body

    if (!filename || !mime_type || !content_base64) {
        console.log('DEBUG: Failure in required parameter validation:', { filename, mime_type, content_base64: 'omitted for length' }); // <-- Log saneado
        return NextResponse.json({ status: "error", message: 'Missing required parameters: filename, mime_type, and content_base64.' }, { status: 400 });
    }

    try {
        // ⭐ KEY CHANGE: Get the validated OAuth2 client and tokens from the centralized function
        const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
        const drive = google.drive({ version: 'v3', auth: oauth2Client });

        // Extract Base64 content without the "data:mime_type;base64," prefix
        const base64Data = content_base64.split(',')[1] || content_base64;
        const decodedContent = Buffer.from(base64Data, 'base64');

        // ⭐⭐⭐ START: KEY SURGICAL MODIFICATION (Create Readable stream from Buffer) ⭐⭐⭐
        const fileStream = new Readable();
        fileStream.push(decodedContent);
        fileStream.push(null); // Indicates the end of the stream
        // ⭐⭐⭐ END: KEY SURGICAL MODIFICATION ⭐⭐⭐

        const fileMetadata: any = {
            name: filename,
            mimeType: mime_type,
        };

        if (parent_folder_id) {
            fileMetadata.parents = [parent_folder_id];
        }

        const res = await drive.files.create({
            requestBody: fileMetadata,
            media: {
                mimeType: mime_type,
                body: fileStream, // <-- Now we pass the stream to the body!
            },
            fields: 'id, name, mimeType, webViewLink, parents', // Request specific fields
        });

        console.log(`✅ File uploaded to Google Drive successfully for user ${userId}:`, res.data.id);
        return NextResponse.json({
            status: "success",
            message: `File "${res.data.name}" uploaded to Google Drive successfully.`,
            action_details: {
                file_id: res.data.id,
                file_name: res.data.name,
                mime_type: res.data.mimeType,
                web_view_link: res.data.webViewLink,
                parent_folder_id: res.data.parents ? res.data.parents[0] : null,
            }
        }, { status: 200 });

    } catch (error: any) {
        console.error('Error uploading Google Drive file:', error.message || error);
        const errorMessage = error.message || 'Unknown error during Google Drive file upload.';
        return NextResponse.json({ status: "error", message: `Error uploading file to Google Drive: ${errorMessage}` }, { status: 200 });
    }
}