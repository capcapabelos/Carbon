import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function DELETE(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const userId = searchParams.get('userId');

        if (!userId) {
            return NextResponse.json(
                { message: 'User ID is required' },
                { status: 400 }
            );
        }
        await query(
            'DELETE FROM api_connections WHERE user_id = $1 AND service_type = $2',
            [userId, 'linkedin']
        );

        return NextResponse.json({
            connected: false,

        });
    } catch (error) {
        console.error('Error checking G Calender connection:', error);
        return NextResponse.json(
            { message: 'Failed to disconnect connection status' },
            { status: 500 }
        );
    }
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

// Explicitly declare other unsupported methods
export async function POST() {
    return NextResponse.json(
        { message: 'Method not allowed' },
        { status: 405 }
    );
}