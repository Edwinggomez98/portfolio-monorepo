import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface ExperienceItem {
  role: string;
  company: string;
  period: string;
  type: 'fullstack' | 'frontend' | 'infra';
  current?: boolean;
  projects: {
    name: string;
    description: string;
    tags: string[];
  }[];
}

@Component({
  selector: 'app-experience',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './experience.component.html',
})
export class ExperienceComponent {
  readonly experiences: ExperienceItem[] = [
    {
      role: 'Full Stack Developer',
      company: 'Kumisoft & Arrsoft',
      period: '2023 — Present',
      current: true,
      type: 'fullstack',
      projects: [
        {
          name: 'Real Estate Platform',
          description:
            'Full platform for property management, search, buy/rent listings, payment gateway integration, advanced reporting modules and an admin panel.',
          tags: ['Angular', 'Node.js', 'PostgreSQL', 'Docker'],
        },
        {
          name: 'ERP Middleware',
          description:
            'Enterprise middleware architecture for bidirectional data synchronization between legacy ERP systems and modern REST APIs.',
          tags: ['PHP', 'Laravel', 'RabbitMQ', 'MySQL', 'Redis'],
        },
        {
          name: 'Fintech Platform',
          description:
            'Financial education platform with responsive learning flows and high-performance content delivery.',
          tags: ['Angular 19', 'NestJS', 'MongoDB', 'Docker', 'API Optimization'],
        },
        {
          name: 'Currency Exchange',
          description:
            'Currency exchange platform with real-time rates, KYC/AML compliance, automated reports and an admin dashboard.',
          tags: ['Angular', 'NestJS', 'TypeORM', 'AWS'],
        },
      ],
    },
    {
      role: 'Frontend Developer',
      company: 'Kumisoft',
      period: '2022 — 2023',
      type: 'frontend',
      projects: [
        {
          name: 'Zendesk Integrations',
          description:
            'Embedded Zendesk apps built on the Zendesk SDK for support workflow automation and agent performance dashboards.',
          tags: ['JavaScript', 'Zendesk SDK', 'REST APIs', 'CSS3'],
        },
        {
          name: 'Web3 Platform',
          description:
            'Decentralized frontend with MetaMask wallet integration, smart contract interaction and on-chain transaction visualization.',
          tags: ['Vue.js', 'Web3.js', 'Ethers.js', 'MetaMask', 'TailwindCSS'],
        },
      ],
    },
  ];

  readonly typeLabels: Record<string, string> = {
    fullstack: 'Full Stack',
    frontend:  'Frontend',
    infra:     'Infrastructure',
  };
}
