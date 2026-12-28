import { Bus, passTestVoid } from '@comunica/core';
import type { IActorBindingsAggregatorFactoryOutput } from '../lib';
import { ActorBindingsAggregatorFactory } from '../lib';

describe('ActorBindingsAggregatorFactory', () => {
  describe('createOutput', () => {
    class Aggregator {
      public async putBindings(): Promise<void> {
        // Do nothing
      }

      public async result(): Promise<undefined> {
        return undefined;
      }
    }

    class ActorAggregator extends ActorBindingsAggregatorFactory {
      public async test(): Promise<any> {
        return passTestVoid();
      }

      public async run(): Promise<IActorBindingsAggregatorFactoryOutput> {
        return this.createOutput(() => new Aggregator());
      }
    }

    it('should return an aggregator that can create others', async() => {
      const actor = new (<any> ActorAggregator)({ name: 'actor', bus: new Bus({ name: 'bus' }) });
      const output = await actor.run();
      expect(output).toBeInstanceOf(Aggregator);
      const aggregators = [ output, output.createAggregator(), output.createAggregator() ];
      expect(aggregators[1]).toBeInstanceOf(Aggregator);
      expect(new Set(aggregators).size).toBe(3);
    });
  });
});
