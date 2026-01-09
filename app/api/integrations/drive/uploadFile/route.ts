import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { ensureDriveTokensAreValid } from '@/lib/google-auth'; 
import { Readable } from 'stream'; 

export async function POST(req: NextRequest) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
    }

    const requestBody = await req.json();
    
    // ⭐⭐ LOG SEGURO: Evita saturar la consola con Base64 ⭐⭐
    const base64Length = requestBody.content_base64 ? requestBody.content_base64.length : 0;
    console.log(`DEBUG: Request body received in uploadFile: Filename: ${requestBody.filename}, MIME Type: ${requestBody.mime_type}, Base64 Length: ${base64Length} characters.`); 

    const { filename, mime_type, content_base64, parent_folder_id } = requestBody; 

    if (!filename || !mime_type || !content_base64 || base64Length === 0) {
        console.log('DEBUG: Failure in required parameter validation:', { filename, mime_type, content_base64_empty: base64Length === 0 }); 
        return NextResponse.json({ status: "error", message: 'Missing required parameters or empty file content.' }, { status: 400 });
    }

    try {
        const { client: oauth2Client } = await ensureDriveTokensAreValid(userId);
        const drive = google.drive({ version: 'v3', auth: oauth2Client });

        // Limpieza de prefijo Base64
        const base64Data = content_base64.includes(',') ? content_base64.split(',')[1] : content_base64;
        const decodedContent = Buffer.from(base64Data, 'base64');

        // Creación de Stream Readable desde el Buffer
        const fileStream = new Readable();
        fileStream.push(decodedContent);
        fileStream.push(null); 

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
                body: fileStream, 
            },
            fields: 'id, name, mimeType, webViewLink, parents',
        });

        console.log(`✅ File uploaded to Google Drive successfully:`, res.data.id);
        return NextResponse.json({
            status: "success",
            message: `File "${res.data.name}" uploaded successfully.`,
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
        const errorMessage = error.message || 'Unknown error during upload.';
        return NextResponse.json({ status: "error", message: `Drive Error: ${errorMessage}` }, { status: 200 });
    }
}