export interface ExtractedNode {
  type: string;
  name: string;
  qualifiedName: string;
  filePath: string;
  startLine?: number;
  endLine?: number;
  language: string;
  layer?: string;
  visibility?: string;
  metadata: Record<string, any>;
}

export interface ExtractedEdge {
  sourceQualifiedName: string;
  sourceType: string;
  targetQualifiedName: string;
  targetType: string;
  edgeType: string;
  metadata?: Record<string, any>;
  confidence?: number;
}
