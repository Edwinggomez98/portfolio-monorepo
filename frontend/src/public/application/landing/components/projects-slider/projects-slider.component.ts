import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ProjectGroupComponent } from './project-group.component';
import { Project } from './project.model';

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

@Component({
  selector: 'app-projects-slider',
  standalone: true,
  imports: [CommonModule, ProjectGroupComponent],
  templateUrl: './projects-slider.component.html',
})
export class ProjectsSliderComponent {
  readonly productionProjects: Project[] = [
    {
      id: 3,
      title: 'Fintech Platform',
      description: 'Financial education platform with responsive learning flows and high-performance content delivery.',
      details:
        'Key frontend challenges included building a fully responsive experience in Angular 16 (later upgraded to Angular 19), ' +
        'integrating a fast media player, and shipping modern design and user flows. ' +
        'The biggest challenge was backend-led: I managed the migration from SQL to MongoDB, where single responses ' +
        'could exceed 18,000 lines of educational content (chapters, modules, and more). ' +
        'Through aggregation pipelines and API optimization, response times dropped from ~15s to 2–4s per module.',
      category: 'Full Stack',
      placeholderColor: 'from-green-400 to-emerald-600',
      tags: ['Angular 19', 'NestJS', 'MongoDB', 'Docker', 'API Optimization'],
      imageUrl: FINANZAS_IMAGES[1],
      gallery: FINANZAS_IMAGES,
    },
    {
      id: 1,
      title: 'Real Estate Platform',
      description:
        'Full platform for property management, search, buy/rent listings, payment gateway integration, advanced reporting modules and an admin panel.',
      category: 'Full Stack',
      placeholderColor: 'from-blue-400 to-blue-600',
      tags: ['Angular', 'Node.js', 'PostgreSQL', 'Docker'],
      imageUrl: REALSTATE_IMAGES[0],
      gallery: REALSTATE_IMAGES,
    },
    {
      id: 2,
      title: 'ERP Middleware',
      description:
        'Enterprise middleware architecture for bidirectional data synchronization between legacy ERP systems and modern REST APIs.',
      category: 'Backend',
      placeholderColor: 'from-purple-400 to-purple-600',
      tags: ['PHP', 'Laravel', 'RabbitMQ', 'MySQL', 'Redis'],
      imageUrl: ERP_MIDDLEWARE_IMAGES[0],
      gallery: ERP_MIDDLEWARE_IMAGES,
    },
    {
      id: 4,
      title: 'Currency Exchange',
      description:
        'Currency exchange platform with real-time rates, KYC/AML compliance, automated reports and an admin dashboard.',
      category: 'Full Stack',
      placeholderColor: 'from-orange-400 to-amber-600',
      tags: ['Angular', 'NestJS', 'TypeORM', 'AWS'],
      imageUrl: CURRENCY_EXCHANGE_IMAGES[0],
      gallery: CURRENCY_EXCHANGE_IMAGES,
    },
    {
      id: 5,
      title: 'Zendesk Integrations',
      description:
        'Embedded Zendesk apps built on the Zendesk SDK for support workflow automation and agent performance dashboards.',
      category: 'Frontend',
      placeholderColor: 'from-cyan-400 to-cyan-600',
      tags: ['JavaScript', 'Zendesk SDK', 'REST APIs', 'CSS3'],
      imageUrl: '/assets/zendesk-integrations.jpg',
    },
    {
      id: 6,
      title: 'Web3 Platform',
      description:
        'Decentralized frontend with MetaMask wallet integration, smart contract interaction and on-chain transaction visualization.',
      category: 'Frontend',
      placeholderColor: 'from-pink-400 to-rose-600',
      tags: ['Vue.js', 'Web3.js', 'Ethers.js', 'MetaMask', 'TailwindCSS'],
      imageUrl: WEB3_IMAGES[0],
      gallery: WEB3_IMAGES,
    },
    {
      id: 9,
      title: 'Tech Workshop',
      description:
        'Store and tech workshop management system with inventory, sales and service orders.',
      category: 'Full Stack',
      placeholderColor: 'from-cyan-400 to-sky-600',
      tags: ['Angular', 'Responsive', 'Render'],
      imageUrl: TALLER_IMAGES[0],
      gallery: TALLER_IMAGES,
      url: 'https://tallertecnologico-front.onrender.com/',
    },
  ];

  readonly prototypes: Project[] = [
    {
      id: 8,
      title: 'MVSCVR',
      description: 'Mobile wallet and marketplace prototype with no backend or real payments.',
      category: 'Prototype',
      placeholderColor: 'from-teal-400 to-teal-600',
      tags: ['React 19', 'TypeScript', 'Zustand', 'Tailwind'],
      imageUrl: MVSCVR_IMAGES[0],
      gallery: MVSCVR_IMAGES,
    },
  ];
}
