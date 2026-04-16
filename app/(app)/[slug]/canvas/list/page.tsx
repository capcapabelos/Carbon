// app/dashboard/canvas/list/page.tsx
// Lista de todos los workflows del usuario

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { 
  Plus, 
  Loader2, 
  Trash2, 
  Clock, 
  MoreVertical,
  FolderOpen,
  Archive,
  ArchiveRestore
} from 'lucide-react';
import type { CanvasWorkflow } from '@/lib/canvas/types';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';

export default function WorkflowListPage() {
  const router = useRouter();
  const { userId, isLoaded } = useAuth();
  const slug = useWorkspaceSlug();
  
  const [workflows, setWorkflows] = useState<CanvasWorkflow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);

  // Fetch workflows
  useEffect(() => {
    if (!isLoaded || !userId) return;

    const fetchWorkflows = async () => {
      setIsLoading(true);
      setError(null);
      
      try {
        const params = new URLSearchParams({
          sortBy: 'updatedAt',
          sortOrder: 'desc',
          isArchived: String(showArchived),
        });
        
        const response = await fetch(`/api/canvas-workflows?${params}`, {
          headers: {
            'Content-Type': 'application/json',
            'X-User-Id': userId,
          },
        });
        
        const result = await response.json();
        
        if (!result.success) {
          throw new Error(result.error);
        }
        
        setWorkflows(result.data);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setIsLoading(false);
      }
    };

    fetchWorkflows();
  }, [userId, isLoaded, showArchived]);

  // Create new workflow
  const handleCreateNew = async () => {
    if (!userId) return;
    
    try {
      const response = await fetch('/api/canvas-workflows', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({
          name: 'Untitled Workflow',
          nodes: [],
          connections: {},
        }),
      });
      
      const result = await response.json();
      
      if (result.success) {
        router.push(buildWorkspacePath(slug, `/canvas/${result.data.id}`));
      }
    } catch (err) {
      console.error('Failed to create workflow:', err);
    }
  };

  // Open workflow
  const handleOpen = (id: string) => {
    router.push(buildWorkspacePath(slug, `/canvas/${id}`));
  };

  // Archive workflow
  const handleArchive = async (id: string) => {
    if (!userId) return;
    
    try {
      await fetch(`/api/canvas-workflows/${id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
      });
      
      setWorkflows(prev => prev.filter(w => w.id !== id));
      setMenuOpen(null);
    } catch (err) {
      console.error('Failed to archive workflow:', err);
    }
  };

  // Restore workflow
  const handleRestore = async (id: string) => {
    if (!userId) return;
    
    try {
      await fetch(`/api/canvas-workflows/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({ isArchived: false }),
      });
      
      setWorkflows(prev => prev.filter(w => w.id !== id));
      setMenuOpen(null);
    } catch (err) {
      console.error('Failed to restore workflow:', err);
    }
  };

  // Delete permanently
  const handleDeletePermanently = async (id: string) => {
    if (!userId) return;
    
    if (!confirm('Are you sure you want to permanently delete this workflow? This cannot be undone.')) {
      return;
    }
    
    try {
      await fetch(`/api/canvas-workflows/${id}?permanent=true`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
      });
      
      setWorkflows(prev => prev.filter(w => w.id !== id));
      setMenuOpen(null);
    } catch (err) {
      console.error('Failed to delete workflow:', err);
    }
  };

  // Format date
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;
    
    return date.toLocaleDateString();
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
              My Workflows
            </h1>
            <p className="text-gray-500 dark:text-gray-400 mt-1">
              {workflows.length} workflow{workflows.length !== 1 ? 's' : ''}
            </p>
          </div>
          
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowArchived(!showArchived)}
              className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors ${
                showArchived 
                  ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' 
                  : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
              }`}
            >
              <Archive size={18} />
              {showArchived ? 'Showing Archived' : 'Show Archived'}
            </button>
            
            <button
              onClick={handleCreateNew}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg flex items-center gap-2 hover:bg-blue-600 transition-colors"
            >
              <Plus size={18} />
              New Workflow
            </button>
          </div>
        </div>

        {/* Content */}
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
          </div>
        ) : error ? (
          <div className="text-center py-20">
            <p className="text-red-500">{error}</p>
          </div>
        ) : workflows.length === 0 ? (
          <div className="text-center py-20">
            <FolderOpen className="h-16 w-16 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
            <p className="text-gray-500 dark:text-gray-400 text-lg">
              {showArchived ? 'No archived workflows' : 'No workflows yet'}
            </p>
            {!showArchived && (
              <button
                onClick={handleCreateNew}
                className="mt-4 px-6 py-3 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
              >
                Create your first workflow
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {workflows.map((workflow) => (
              <div
                key={workflow.id}
                className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 hover:shadow-lg transition-shadow cursor-pointer relative group"
                onClick={() => handleOpen(workflow.id)}
              >
                {/* Menu Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen(menuOpen === workflow.id ? null : workflow.id);
                  }}
                  className="absolute top-3 right-3 p-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-gray-200 dark:hover:bg-gray-600"
                >
                  <MoreVertical size={16} />
                </button>

                {/* Dropdown Menu */}
                {menuOpen === workflow.id && (
                  <div 
                    className="absolute top-10 right-3 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 py-1 z-10 min-w-[150px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {showArchived ? (
                      <>
                        <button
                          onClick={() => handleRestore(workflow.id)}
                          className="w-full px-4 py-2 text-left text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
                        >
                          <ArchiveRestore size={14} />
                          Restore
                        </button>
                        <button
                          onClick={() => handleDeletePermanently(workflow.id)}
                          className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-2"
                        >
                          <Trash2 size={14} />
                          Delete Forever
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => handleArchive(workflow.id)}
                        className="w-full px-4 py-2 text-left text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
                      >
                        <Archive size={14} />
                        Archive
                      </button>
                    )}
                  </div>
                )}

                {/* Card Content */}
                <div className="mb-3">
                  <h3 className="font-semibold text-gray-900 dark:text-white truncate">
                    {workflow.name}
                  </h3>
                  {workflow.description && (
                    <p className="text-sm text-gray-500 dark:text-gray-400 truncate mt-1">
                      {workflow.description}
                    </p>
                  )}
                </div>

                {/* Stats */}
                <div className="flex items-center justify-between text-sm text-gray-500 dark:text-gray-400">
                  <span>{workflow.nodes.length} nodes</span>
                  <span className="flex items-center gap-1">
                    <Clock size={14} />
                    {formatDate(workflow.updatedAt)}
                  </span>
                </div>

                {/* Tags */}
                {workflow.tags && workflow.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-3">
                    {workflow.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 text-xs bg-gray-100 dark:bg-gray-700 rounded-full"
                      >
                        {tag}
                      </span>
                    ))}
                    {workflow.tags.length > 3 && (
                      <span className="text-xs text-gray-400">
                        +{workflow.tags.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Click outside to close menu */}
      {menuOpen && (
        <div 
          className="fixed inset-0 z-0"
          onClick={() => setMenuOpen(null)}
        />
      )}
    </div>
  );
}