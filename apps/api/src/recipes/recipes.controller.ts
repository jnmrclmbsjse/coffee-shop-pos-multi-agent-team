import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  type ProductRecipe,
  type RecipeIngredient,
  type RecipeTask,
  Role,
  type SavedRecipe,
} from '@coffee-shop/shared';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SaveRecipeDto } from './recipes.dto';
import { RecipesService } from './recipes.service';

@Controller('recipes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class RecipesController {
  constructor(private readonly recipes: RecipesService) {}

  @Get('ingredients')
  listIngredients(): Promise<RecipeIngredient[]> {
    return this.recipes.listIngredients();
  }

  @Get('products')
  listTasks(): Promise<RecipeTask[]> {
    return this.recipes.listTasks();
  }

  @Get('products/:productId')
  get(
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<ProductRecipe> {
    return this.recipes.get(productId);
  }

  @Post('products/:productId')
  save(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() input: SaveRecipeDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SavedRecipe> {
    return this.recipes.save(productId, input, request.user!.id);
  }
}
