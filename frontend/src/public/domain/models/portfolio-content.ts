/**
 * Contenido y modelo de la landing (capa de dominio del slice `landing`).
 * Conserva los textos y datos existentes de la landing original; solo se
 * añaden metadatos estructurales (nodos del diagrama, casos de estudio).
 */

export type ProjectCategory = 'Full Stack' | 'Backend' | 'Frontend' | 'Prototype';

export interface Project {
  /** Identificador estable: se usa como `#project-<id>` para enlazarlo desde el diagrama. */
  id: string;
  title: string;
  description: string;
  details?: string;
  category: ProjectCategory;
  tags: string[];
  imageUrl: string;
  gallery?: string[];
  url?: string;
  /** Enlace interno del router (demo en vivo). */
  internalUrl?: string;
  /** Prototipo sin backend ni pagos reales. */
  isPrototype?: boolean;
}

export interface StudyRow {
  label: string;
  text: string;
}

export interface CaseStudy {
  project: Project;
  /** Fila de contexto, decisión y resultado: solo datos ya documentados. */
  rows: StudyRow[];
}

export interface DiagramNode {
  id: 'frontend' | 'api' | 'queues' | 'database' | 'legacy';
  label: string;
  /** Tecnologías concretas que se resaltan al seleccionar el nodo. */
  techs: string[];
  /** Nodos conectados (para iluminar aristas). */
  connections: DiagramNode['id'][];
  /** Posición en el viewBox 720×440 del SVG. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/* ── Imágenes (las mismas que usaba la landing) ─────────────────────────── */

const FINANZAS_IMAGES = Array.from(
  { length: 8 },
  (_, i) => `/assets/finanzas (${i + 1}).png`,
);
const REALSTATE_IMAGES = Array.from(
  { length: 3 },
  (_, i) => `/assets/realState ${i + 1}.png`,
);
const CURRENCY_EXCHANGE_IMAGES = [
  '/assets/web-landing.png',
  '/assets/web-login.png',
  '/assets/web-mock-main.png',
  '/assets/web-mock-quotization.png',
  '/assets/web-mock-history.png',
  '/assets/admin-mock-board.png',
  '/assets/admin-mock-profiles.png',
  '/assets/admin-mock-settings.png',
];
const ERP_MIDDLEWARE_IMAGES = [
  '/assets/01-login.png',
  '/assets/02-dashboard.png',
  '/assets/03-integraciones.png',
  '/assets/04-proveedor.png',
  '/assets/05-productos.png',
  '/assets/06-inventarios.png',
  '/assets/07-ventas.png',
  '/assets/08-precios.png',
];
const MVSCVR_IMAGES = [
  '/assets/mvscvr-01-onboarding.png',
  '/assets/mvscvr-02-inicio.png',
  '/assets/mvscvr-03-finanzas.png',
  '/assets/mvscvr-04-servicios.png',
  '/assets/mvscvr-05-producto.png',
  '/assets/mvscvr-06-comunidad.png',
  '/assets/mvscvr-07-perfil.png',
  '/assets/mvscvr-08-pago.png',
];
const TALLER_IMAGES = [
  '/assets/taller-01-ventas.png',
  '/assets/taller-02-inventario.png',
  '/assets/taller-03-servicios.png',
  '/assets/taller-04-caja.png',
  '/assets/taller-05-deudas.png',
];
const WEB3_IMAGES = [
  '/assets/web3-01-landing.png',
  '/assets/web3-02-balance.png',
  '/assets/web3-03-nft.png',
  '/assets/web3-04-settings.png',
  '/assets/web3-05-transfers.png',
];

/* ── Proyectos ──────────────────────────────────────────────────────────── */

const FINANCIAS: Project = {
  id: 'fintech',
  title: 'Fintech Platform',
  description:
    'Financial education platform with responsive learning flows and high-performance content delivery.',
  details:
    'Key frontend challenges included building a fully responsive experience in Angular 16 (later upgraded to Angular 19), ' +
    'integrating a fast media player, and shipping modern design and user flows. ' +
    'The biggest challenge was backend-led: I managed the migration from SQL to MongoDB, where single responses ' +
    'could exceed 18,000 lines of educational content (chapters, modules, and more). ' +
    'Through aggregation pipelines and API optimization, response times dropped from ~15s to 2–4s per module.',
  category: 'Full Stack',
  tags: ['Angular 19', 'NestJS', 'MongoDB', 'Docker', 'API Optimization'],
  imageUrl: FINANZAS_IMAGES[1],
  gallery: FINANZAS_IMAGES,
};

const REALSTATE: Project = {
  id: 'real-estate',
  title: 'Real Estate Platform',
  description:
    'Full platform for property management, search, buy/rent listings, payment gateway integration, advanced reporting modules and an admin panel.',
  category: 'Full Stack',
  tags: ['Angular', 'Node.js', 'PostgreSQL', 'Docker'],
  imageUrl: REALSTATE_IMAGES[0],
  gallery: REALSTATE_IMAGES,
};

const ERP_MIDDLEWARE: Project = {
  id: 'erp-middleware',
  title: 'ERP Middleware',
  description:
    'Enterprise middleware architecture for bidirectional data synchronization between legacy ERP systems and modern REST APIs.',
  category: 'Backend',
  tags: ['PHP', 'Laravel', 'RabbitMQ', 'MySQL', 'Redis'],
  imageUrl: ERP_MIDDLEWARE_IMAGES[1],
  gallery: ERP_MIDDLEWARE_IMAGES,
};

const CURRENCY_EXCHANGE: Project = {
  id: 'currency-exchange',
  title: 'Currency Exchange',
  description:
    'Currency exchange platform with real-time rates, KYC/AML compliance, automated reports and an admin dashboard.',
  category: 'Full Stack',
  tags: ['Angular', 'NestJS', 'TypeORM', 'AWS'],
  imageUrl: CURRENCY_EXCHANGE_IMAGES[5],
  gallery: CURRENCY_EXCHANGE_IMAGES,
};

const ZENDESK: Project = {
  id: 'zendesk',
  title: 'Zendesk Integrations',
  description:
    'Embedded Zendesk apps built on the Zendesk SDK for support workflow automation and agent performance dashboards.',
  category: 'Frontend',
  tags: ['JavaScript', 'Zendesk SDK', 'REST APIs', 'CSS3'],
  imageUrl: '/assets/zendesk-integrations.jpg',
};

const WEB3: Project = {
  id: 'web3',
  title: 'Web3 Platform',
  description:
    'Decentralized frontend with MetaMask wallet integration, smart contract interaction and on-chain transaction visualization.',
  category: 'Frontend',
  tags: ['Vue.js', 'Web3.js', 'Ethers.js', 'MetaMask', 'TailwindCSS'],
  imageUrl: WEB3_IMAGES[0],
  gallery: WEB3_IMAGES,
};

const TECH_WORKSHOP: Project = {
  id: 'tech-workshop',
  title: 'Tech Workshop',
  description:
    'Store and tech workshop management system with inventory, sales and service orders.',
  category: 'Full Stack',
  tags: ['Angular', 'Responsive', 'Render'],
  imageUrl: TALLER_IMAGES[0],
  gallery: TALLER_IMAGES,
  url: 'https://tallertecnologico-front.onrender.com/',
};

const ERP_DEMO: Project = {
  id: 'erp-demo',
  title: 'ERP Demo',
  description:
    'Interactive ERP/POS demo with products, orders, invoices, audit trail and role-based access.',
  category: 'Full Stack',
  tags: ['Angular', 'NestJS', 'PostgreSQL'],
  imageUrl: '/assets/demos/erp-demo.png',
  internalUrl: '/erp',
};

const COTIZADOR: Project = {
  id: 'cotizador',
  title: 'Quote Generator',
  description:
    'Generate professional quotes with reactive state management and one-click PDF download.',
  category: 'Full Stack',
  tags: ['NgRx Store', 'jsPDF', 'Angular 19'],
  imageUrl: '/assets/demos/cotizador.png',
  internalUrl: '/cotizador',
};

const MVSCVR: Project = {
  id: 'mvscvr',
  title: 'MVSCVR',
  description: 'Mobile wallet and marketplace prototype with no backend or real payments.',
  category: 'Prototype',
  tags: ['React 19', 'TypeScript', 'Zustand', 'Tailwind'],
  imageUrl: MVSCVR_IMAGES[0],
  gallery: MVSCVR_IMAGES,
  isPrototype: true,
};

export const CASE_STUDIES: CaseStudy[] = [
  {
    project: ERP_MIDDLEWARE,
    rows: [
      {
        label: 'What it is',
        text: 'Middleware for bidirectional data synchronization between legacy ERP systems and modern REST APIs.',
      },
      {
        label: 'Key parts',
        text: 'PHP and Laravel services, RabbitMQ for asynchronous work, Redis and MySQL as data stores.',
      },
    ],
  },
  {
    project: CURRENCY_EXCHANGE,
    rows: [
      {
        label: 'What it is',
        text: 'Currency exchange platform with real-time rates, KYC/AML compliance, automated reports and an admin dashboard.',
      },
      {
        label: 'Key parts',
        text: 'Angular client, NestJS API with TypeORM, deployed on AWS.',
      },
    ],
  },
  {
    project: FINANCIAS,
    rows: [
      {
        label: 'Problem',
        text: 'Single learning responses exceeded 18,000 lines of content (chapters, modules and more).',
      },
      {
        label: 'Decision',
        text: 'Led the backend migration from SQL to MongoDB and optimized it with aggregation pipelines and API optimization.',
      },
      {
        label: 'Result',
        text: 'Response times per module dropped from ~15s to 2–4s; the Angular 16 client was upgraded to Angular 19.',
      },
    ],
  },
];

/** Resto de proyectos: lista compacta (sin repetir los 3 casos de estudio). */
export const MORE_PROJECTS: Project[] = [
  { ...ERP_DEMO, details: 'Live demo inside this portfolio: products, orders, invoices, audit trail and role-based access.' },
  TECH_WORKSHOP,
  ZENDESK,
  WEB3,
  REALSTATE,
  MVSCVR,
];

export const DEMOS: Project[] = [ERP_DEMO, COTIZADOR, TECH_WORKSHOP];

export const ALL_PROJECTS: Project[] = [
  ERP_MIDDLEWARE,
  CURRENCY_EXCHANGE,
  FINANCIAS,
  ...MORE_PROJECTS.filter((p) => !CASE_STUDIES.some((c) => c.project.id === p.id)),
];

/* ── Diagrama “Sistemas conectados” ─────────────────────────────────────── */

export const DIAGRAM_NODES: DiagramNode[] = [
  {
    id: 'frontend',
    label: 'Frontend',
    techs: ['Angular', 'Angular 19', 'Vue.js', 'TypeScript', 'JavaScript', 'TailwindCSS', 'CSS3', 'React 19', 'Zustand', 'Responsive', 'Ethers.js', 'Web3.js'],
    connections: ['api'],
    x: 24,
    y: 28,
    width: 196,
    height: 64,
  },
  {
    id: 'api',
    label: 'API',
    techs: ['NestJS', 'Node.js', 'PHP', 'Laravel', 'TypeORM', 'REST APIs', 'Zendesk SDK'],
    connections: ['frontend', 'queues', 'database', 'legacy'],
    x: 262,
    y: 168,
    width: 196,
    height: 64,
  },
  {
    id: 'queues',
    label: 'Queues',
    techs: ['RabbitMQ', 'Redis', 'Docker'],
    connections: ['api', 'database'],
    x: 24,
    y: 348,
    width: 196,
    height: 64,
  },
  {
    id: 'database',
    label: 'Database',
    techs: ['PostgreSQL', 'MySQL', 'MongoDB'],
    connections: ['api', 'queues', 'legacy'],
    x: 500,
    y: 348,
    width: 196,
    height: 64,
  },
  {
    id: 'legacy',
    label: 'Legacy systems',
    techs: ['Zendesk SDK', 'MetaMask'],
    connections: ['api', 'database'],
    x: 500,
    y: 28,
    width: 196,
    height: 64,
  },
];

/**
 * Aristas del diagrama. `from`/`to` son nodos conectados; `edge` es un texto
 * para el `aria-label` de la relación.
 */
export const DIAGRAM_EDGES: { from: DiagramNode['id']; to: DiagramNode['id']; label: string }[] = [
  { from: 'frontend', to: 'api', label: 'Frontend ↔ API' },
  { from: 'api', to: 'queues', label: 'API ↔ Queues' },
  { from: 'api', to: 'database', label: 'API ↔ Database' },
  { from: 'api', to: 'legacy', label: 'API ↔ Legacy systems' },
  { from: 'queues', to: 'database', label: 'Queues ↔ Database' },
  { from: 'database', to: 'legacy', label: 'Database ↔ Legacy systems' },
];

/** Tecnologías concretas del selector rápido (junto al diagrama). */
export const QUICK_TECHS = ['Angular', 'NestJS', 'RabbitMQ', 'PostgreSQL'];

/* ── Experiencia, skills y educación (mismos datos) ─────────────────────── */

export interface ExperienceItem {
  role: string;
  company: string;
  period: string;
  current?: boolean;
  projects: { name: string; tags: string[] }[];
}

export const EXPERIENCE: ExperienceItem[] = [
  {
    role: 'Full Stack Developer',
    company: 'Kumisoft & Arrsoft',
    period: '2023 — Present',
    current: true,
    projects: [
      { name: 'Real Estate Platform', tags: ['Angular', 'Node.js', 'PostgreSQL', 'Docker'] },
      { name: 'ERP Middleware', tags: ['PHP', 'Laravel', 'RabbitMQ', 'MySQL', 'Redis'] },
      { name: 'Fintech Platform', tags: ['Angular 19', 'NestJS', 'MongoDB', 'Docker', 'API Optimization'] },
      { name: 'Currency Exchange', tags: ['Angular', 'NestJS', 'TypeORM', 'AWS'] },
    ],
  },
  {
    role: 'Frontend Developer',
    company: 'Kumisoft',
    period: '2022 — 2023',
    projects: [
      { name: 'Zendesk Integrations', tags: ['JavaScript', 'Zendesk SDK', 'REST APIs', 'CSS3'] },
      { name: 'Web3 Platform', tags: ['Vue.js', 'Web3.js', 'Ethers.js', 'MetaMask', 'TailwindCSS'] },
    ],
  },
];

export interface SkillCategory {
  title: string;
  skills: string[];
}

/** Skills sin porcentajes: solo nombres, agrupados por área de especialización. */
export const SKILL_CATEGORIES: SkillCategory[] = [
  {
    title: 'Core Development',
    skills: ['Angular (v12–19)', 'TypeScript', 'Node.js / NestJS', 'REST APIs / GraphQL', 'PostgreSQL / MySQL', 'PHP / Laravel', 'Vue.js / Nuxt.js'],
  },
  {
    title: 'Mobile & Devices',
    skills: ['Responsive Design', 'PWA', 'React Native', 'Ionic Framework'],
  },
  {
    title: 'Software & Architecture',
    skills: ['Clean Architecture', 'Microservices', 'CI/CD (GitHub Actions)', 'Docker / Compose', 'Web3 / Ethers.js'],
  },
  {
    title: 'Hardware & Systems',
    skills: ['Git / GitFlow', 'Linux / Ubuntu Server', 'Nginx / Apache', 'AWS (EC2, S3, RDS)', 'Bash / PowerShell'],
  },
];

export const EXTRA_SKILLS = [
  'Zendesk SDK', 'Jira', 'Figma', 'Postman', 'ESLint / Prettier', 'Jest / Karma', 'Swagger / OpenAPI',
  'MongoDB', 'Prisma ORM', 'TailwindCSS', 'SCSS', 'WebSockets', 'OAuth 2.0', 'JWT', 'Web Vitals',
];

export interface EducationItem {
  degree: string;
  institution: string;
  year: string;
  description: string;
  highlight?: string;
}

export const EDUCATION: EducationItem[] = [
  {
    degree: 'Computer Engineering',
    institution: 'Instituto Universitario de Tecnología Agroindustrial Región los Andes (IUT)',
    year: '2020',
    description: 'Comprehensive training in information systems, programming, networking, databases and software architecture.',
    highlight: 'TSU + Engineering',
  },
  {
    degree: 'High School Diploma — Sciences',
    institution: 'Private Educational Institution',
    year: '2015',
    description: 'Science track with a strong mathematical and logical foundation that reinforces analytical thinking.',
  },
];

export const CERTIFICATIONS = [
  { name: 'Angular — Application Development', provider: 'Udemy', year: '2022' },
  { name: 'Docker & Kubernetes Essentials', provider: 'Platzi', year: '2023' },
  { name: 'AWS Cloud Practitioner Essentials', provider: 'AWS Training', year: '2023' },
  { name: 'Web3 & Blockchain Fundamentals', provider: 'Coursera', year: '2022' },
];

/* ── Utilidades de estado del diagrama ──────────────────────────────────── */

/** Proyectos que usan alguna tecnología del nodo, en orden de la portfolio. */
export function projectsForNode(nodeId: DiagramNode['id']): Project[] {
  const node = DIAGRAM_NODES.find((n) => n.id === nodeId);
  if (!node) return [];
  return ALL_PROJECTS.filter((project) =>
    project.tags.some((tag) => node.techs.some((tech) => tech.toLowerCase() === tag.toLowerCase())),
  );
}