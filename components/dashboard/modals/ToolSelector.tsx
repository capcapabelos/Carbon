"use client";

import React, { useState, useMemo, useEffect, useRef } from 'react';
import styles from '@/styles/ToolSelector.module.css';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { 
  Search, 
  Plus, 
  ChevronRight, 
  Zap, 
  ShoppingBag, 
  Mail, 
  Share2, 
  PenTool,
  X
} from 'lucide-react';

interface ToolSelectorProps {
  onSelectTool: (toolName: string) => void;
}

export default function ToolSelector({ onSelectTool }: ToolSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Cerrar al hacer click fuera
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const categories = useMemo(() => {
    const groups: Record<string, any[]> = {
      Shopify: [],
      Google: [],
      Social: [],
      Productivity: [],
      Otros: []
    };

    allAvailableTools.forEach(tool => {
      const name = tool.function.name.toLowerCase();
      if (name.includes('shopify')) groups.Shopify.push(tool);
      else if (name.includes('gmail') || name.includes('drive') || name.includes('calendar')) groups.Google.push(tool);
      else if (name.includes('instagram') || name.includes('facebook') || name.includes('tiktok') || name.includes('xpost')) groups.Social.push(tool);
      else if (name.includes('notion') || name.includes('slack') || name.includes('generator')) groups.Productivity.push(tool);
      else groups.Otros.push(tool);
    });

    return groups;
  }, []);

  const getIcon = (cat: string) => {
    switch (cat) {
      case 'Shopify': return <ShoppingBag size={14} />;
      case 'Google': return <Mail size={14} />;
      case 'Social': return <Share2 size={14} />;
      case 'Productivity': return <PenTool size={14} />;
      default: return <Zap size={14} />;
    }
  };

  const filteredCategories = useMemo(() => {
    const filtered: Record<string, any[]> = {};
    Object.keys(categories).forEach(cat => {
      const found = categories[cat].filter(t => 
        t.function.name.toLowerCase().includes(search.toLowerCase()) ||
        t.function.description.toLowerCase().includes(search.toLowerCase())
      );
      if (found.length > 0) filtered[cat] = found;
    });
    return filtered;
  }, [search, categories]);

  return (
    <div className={styles.container} ref={dropdownRef}>
      <button 
        className={`${styles.addBtn} ${isOpen ? styles.active : ''}`} 
        onClick={() => setIsOpen(!isOpen)}
        type="button"
      >
        <div className={styles.plusIcon}>
          {isOpen ? <X size={18} strokeWidth={3} /> : <Plus size={18} strokeWidth={3} />}
        </div>
        <span>{isOpen ? 'Cerrar selector' : 'Añadir nueva acción técnica'}</span>
      </button>

      {isOpen && (
        <div className={styles.dropdown}>
          <div className={styles.searchWrapper}>
            <Search className={styles.searchIcon} size={16} />
            <input 
              autoFocus
              className={styles.searchInput}
              placeholder="Buscar herramienta (ej: Shopify, Email...)"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className={styles.scrollArea}>
            {Object.keys(filteredCategories).length === 0 ? (
              <div className={styles.noResults}>No se encontraron herramientas</div>
            ) : (
              Object.keys(filteredCategories).map(cat => (
                <div key={cat} className={styles.categorySection}>
                  <div className={styles.categoryHeader}>
                    {getIcon(cat)}
                    <span>{cat}</span>
                  </div>
                  <div className={styles.toolList}>
                    {filteredCategories[cat].map(tool => (
                      <button 
                        key={tool.function.name}
                        className={styles.toolItem}
                        onClick={() => {
                          onSelectTool(tool.function.name);
                          setIsOpen(false);
                          setSearch("");
                        }}
                      >
                        <div className={styles.toolInfo}>
                          <span className={styles.toolName}>{tool.function.name}</span>
                          <p className={styles.toolDesc}>{tool.function.description}</p>
                        </div>
                        <ChevronRight size={14} className={styles.arrow} />
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}