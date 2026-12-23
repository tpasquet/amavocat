import { Component, Input, ChangeDetectionStrategy } from '@angular/core';

interface ExpertiseItem {
  /** Translation key suffix of the item, appended to `itemsKey` */
  key: string;
  /** Bootstrap Icons class */
  icon: string;
}

interface ExpertiseGroup {
  /** Translation key suffix of the group, under `expertise.groups` */
  key: string;
  items: ExpertiseItem[];
}

/**
 * The situations the firm handles, as cards grouped by area of law.
 * The item texts come from the page's own translations (`itemsKey`), the group labels are shared.
 */
@Component({
  selector: 'app-expertise-grid',
  templateUrl: './expertise-grid.component.html',
  styleUrls: ['./expertise-grid.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ExpertiseGridComponent {
  /** Translation key of the object holding the item texts, e.g. `home.expertise.items` */
  @Input({ required: true }) itemsKey!: string;

  readonly groups: ExpertiseGroup[] = [
    {
      key: 'labor',
      items: [
        { key: 'litigation', icon: 'ph-briefcase' },
        { key: 'safety', icon: 'ph-shield-check' },
        { key: 'harassment', icon: 'ph-user-minus' },
        { key: 'inaptitude', icon: 'ph-clipboard-text' },
      ],
    },
    {
      key: 'socialSecurity',
      items: [
        { key: 'accidents', icon: 'ph-bandaids' },
        { key: 'diseases', icon: 'ph-stethoscope' },
        { key: 'disability', icon: 'ph-percent' },
        { key: 'organisms', icon: 'ph-bank' },
      ],
    },
    {
      key: 'personalInjury',
      items: [{ key: 'trafficAccidents', icon: 'ph-car-profile' }],
    },
  ];
}
