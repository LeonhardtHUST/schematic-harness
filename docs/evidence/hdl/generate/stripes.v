// Opposite index directions and nonzero origin on A and Y.
module stripes #(parameter integer W = 3)(
  input [W:1] A,
  input [0:W-1] B,
  output [W:1] Y
);
  genvar i;
  generate
    for (i = 0; i < W; i = i + 1) begin : lanes
      stripe u (.X(A[W-i]), .E(B[i]), .Z(Y[W-i]));
    end
  endgenerate
endmodule

module stripe(input X, E, output Z);
  assign Z = ~(~X & E);
endmodule
