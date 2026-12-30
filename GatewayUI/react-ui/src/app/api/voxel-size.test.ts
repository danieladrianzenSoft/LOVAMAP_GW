import axios from "axios";
import agent from "./agent";

jest.mock("../stores/store", () => ({ store: {} }));
jest.mock("axios", () => ({
    defaults: {},
    interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    get: jest.fn(),
}));

it.each<[string | undefined, number | undefined]>([
    ["0.02", 0.02],
    ["1.5", 1.5],
    ["2", 2],
    [undefined, undefined],
])("reads X-Voxel-Size %s from a domain response", async (header, expected) => {
    (axios.get as jest.Mock).mockResolvedValue({ headers: { "x-voxel-size": header } });
    const { domain } = await agent.Domains.visualize(1);
    expect(domain.voxelSize).toBe(expected);
});
