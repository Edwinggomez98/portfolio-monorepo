export interface Project {
  id: number;
  title: string;
  description: string;
  details?: string;
  category: string;
  placeholderColor: string;
  tags: string[];
  imageUrl: string;
  gallery?: string[];
  url?: string;
}
