import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ListingMap } from '../../shared/listing-map/listing-map';

// Buyer landing: every bookable listing on a map of Indonesia. The catalog list stays on
// /rentals; this page only adds the geographic view.
@Component({
  selector: 'app-listing-map-page',
  imports: [ListingMap, RouterLink],
  templateUrl: './listing-map-page.html',
  styleUrl: './listing-map-page.scss',
})
export class ListingMapPage {}
